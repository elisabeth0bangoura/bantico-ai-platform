"use client";

import React, { useMemo, useState } from "react";
import { ChevronDown } from "lucide-react";

type ProfileForm = {
  firstName: string;
  lastName: string;
  email: string;
  language: string;
  timezone: string;
};

const LANGUAGES = [
  { value: "en-US", label: "English (US)" },
  { value: "en-GB", label: "English (UK)" },
  { value: "de-DE", label: "Deutsch" },
  { value: "fr-FR", label: "Français" },
];

const TIMEZONES = [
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
  firstName: "Jasmine",
  lastName: "Anderson",
  email: "elisabeth97bangoura@gmail.com",
  language: "en-US",
  timezone: "Europe/Berlin",
};

export default function ProfileSettingsPage() {
  const [form, setForm] = useState<ProfileForm>(INITIAL_FORM);
  const [savedForm, setSavedForm] = useState<ProfileForm>(INITIAL_FORM);
  const [saving, setSaving] = useState(false);

  const hasChanges = useMemo(
    () => JSON.stringify(form) !== JSON.stringify(savedForm),
    [form, savedForm],
  );

  function updateField<K extends keyof ProfileForm>(
    key: K,
    value: ProfileForm[K],
  ) {
    setForm((current) => ({
      ...current,
      [key]: value,
    }));
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!hasChanges || saving) return;

    setSaving(true);

    try {
      // Replace this with your Firestore/profile update call.
      await Promise.resolve();
      setSavedForm(form);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="relative min-h-screen w-full bg-[#f6f6f6]">
      <div className="min-h-screen w-full overflow-y-auto bg-[#f6f6f6]">
        <div className="mx-auto flex min-h-screen w-full max-w-[850px] flex-col px-6 pb-[120px] pt-[72px]">
          <form
            onSubmit={handleSubmit}
            className="flex w-full flex-1 flex-col"
          >
            <header className="mb-9 flex flex-col gap-1 px-1.5">
              <h2 className="m-0 text-[24px] font-[500] leading-[1.29] tracking-[-0.0125em] text-black/85">
                Profile
              </h2>

              <p className="m-0 text-[13px] font-[425] leading-[1.38] text-black/50">
                Manage settings for your personal profile.
              </p>
            </header>

            <div className="flex flex-1 flex-col pb-3">
              <div className="flex w-full items-center justify-between gap-2">
                <label className="mt-4 block w-full text-[13px] font-[425] leading-[1.38] text-black/60">
                  First name

                  <input
                    type="text"
                    value={form.firstName}
                    onChange={(event) =>
                      updateField("firstName", event.target.value)
                    }
                    placeholder="First name"
                    className="mt-1 inline-block h-8 min-h-8 w-full appearance-none rounded-md border-[0.5px] border-black/[0.08] bg-transparent px-3 py-2 text-[13px] font-[425] text-black/85 caret-[#6f6aff] outline-none transition placeholder:text-black/35 hover:border-black/[0.14] focus:border-[#7A74FF]/45 focus:ring-1 focus:ring-[#7A74FF]/10"
                  />
                </label>

                <label className="mt-4 block w-full text-[13px] font-[425] leading-[1.38] text-black/60">
                  Last name

                  <input
                    type="text"
                    value={form.lastName}
                    onChange={(event) =>
                      updateField("lastName", event.target.value)
                    }
                    placeholder="Last name"
                    className="mt-1 inline-block h-8 min-h-8 w-full appearance-none rounded-md border-[0.5px] border-black/[0.08] bg-transparent px-3 py-2 text-[13px] font-[425] text-black/85 caret-[#6f6aff] outline-none transition placeholder:text-black/35 hover:border-black/[0.14] focus:border-[#7A74FF]/45 focus:ring-1 focus:ring-[#7A74FF]/10"
                  />
                </label>
              </div>

              <label className="mt-4 block text-[13px] font-[425] leading-[1.38] text-black/60">
                Email

                <input
                  type="text"
                  value={form.email}
                  disabled
                  placeholder="Email"
                  className="mt-1 inline-block h-8 min-h-8 w-full appearance-none rounded-md border-[0.5px] border-black/[0.08] bg-black/[0.025] px-3 py-2 text-[13px] font-[425] text-black/40 outline-none disabled:cursor-not-allowed"
                />
              </label>

              <label className="mb-[5px] mt-4 block text-[13px] font-[425] leading-[1.38] text-black/60">
                Language
              </label>

              <div className="relative">
                <select
                  value={form.language}
                  onChange={(event) =>
                    updateField("language", event.target.value)
                  }
                  className="h-8 w-full appearance-none rounded-md border-[0.5px] border-black/[0.08] bg-transparent px-3 pr-9 text-[12px] font-[500] text-black/75 outline-none transition hover:border-black/[0.14] hover:bg-black/[0.015] focus:border-[#7A74FF]/45 focus:ring-1 focus:ring-[#7A74FF]/10"
                >
                  {LANGUAGES.map((language) => (
                    <option key={language.value} value={language.value}>
                      {language.label}
                    </option>
                  ))}
                </select>

                <ChevronDown
                  aria-hidden="true"
                  className="pointer-events-none absolute right-3 top-1/2 h-[14px] w-[14px] -translate-y-1/2 text-black/45"
                  strokeWidth={1.8}
                />
              </div>

              <label className="mb-[5px] mt-4 block text-[13px] font-[425] leading-[1.38] text-black/60">
                Timezone
              </label>

              <div className="relative">
                <select
                  value={form.timezone}
                  onChange={(event) =>
                    updateField("timezone", event.target.value)
                  }
                  className="h-8 w-full appearance-none rounded-md border-[0.5px] border-black/[0.08] bg-transparent px-3 pr-9 text-[12px] font-[500] text-black/75 outline-none transition hover:border-black/[0.14] hover:bg-black/[0.015] focus:border-[#7A74FF]/45 focus:ring-1 focus:ring-[#7A74FF]/10"
                >
                  {TIMEZONES.map((timezone) => (
                    <option key={timezone.value} value={timezone.value}>
                      {timezone.label}
                    </option>
                  ))}
                </select>

                <ChevronDown
                  aria-hidden="true"
                  className="pointer-events-none absolute right-3 top-1/2 h-[14px] w-[14px] -translate-y-1/2 text-black/45"
                  strokeWidth={1.8}
                />
              </div>
            </div>

            <div className="flex shrink-0 flex-row py-6">
              <button
                type="submit"
                disabled={!hasChanges || saving}
                className="inline-flex h-8 shrink-0 items-center justify-center rounded-md border-[0.5px] border-black bg-black px-3 text-[12px] font-[500] text-white shadow-[0_1px_2px_rgba(0,0,0,0.04)] outline-none transition hover:bg-[#171717] disabled:cursor-default disabled:border-black/[0.08] disabled:bg-black/[0.04] disabled:text-black/25 disabled:shadow-none"
              >
                {saving ? "Updating…" : "Update"}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}