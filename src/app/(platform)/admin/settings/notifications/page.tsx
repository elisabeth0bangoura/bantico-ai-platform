"use client";

import React, { useState } from "react";
import { Check } from "lucide-react";

type NotificationSettings = {
  email: boolean;
  inApp: boolean;
};

const INITIAL_SETTINGS: NotificationSettings = {
  email: true,
  inApp: true,
};

function NotificationToggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={onChange}
      className={[
        "relative inline-flex h-6 w-10 shrink-0 items-center rounded-full transition-all",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#918DEF]/20 focus-visible:ring-offset-2",
        checked
          ? "bg-[#918DEF]"
          : "bg-black/[0.10] hover:bg-black/[0.14]",
      ].join(" ")}
    >
      <span
        className={[
          "flex h-5 w-5 items-center justify-center rounded-full bg-white shadow-[0_1px_2px_rgba(0,0,0,0.15)] transition-transform duration-150",
          checked ? "translate-x-[18px]" : "translate-x-[2px]",
        ].join(" ")}
      >
        {checked ? (
          <Check
            className="h-3 w-3 text-[#918DEF]"
            strokeWidth={2.4}
          />
        ) : null}
      </span>
    </button>
  );
}

export default function NotificationSettingsPage() {
  const [settings, setSettings] =
    useState<NotificationSettings>(INITIAL_SETTINGS);

  function toggleSetting(
    key: keyof NotificationSettings,
  ) {
    setSettings((current) => ({
      ...current,
      [key]: !current[key],
    }));

    // Add Firestore persistence here when the backend is ready.
  }

  return (
    <div className="min-h-screen w-full bg-[#fff] text-[#18181b]">
      <div className="w-full pt-20">
        <div className="flex w-full flex-col items-center justify-center gap-1 px-5">
          <h1 className="text-2xl font-medium tracking-tight text-[#18181b]">
            Notifications
          </h1>

          <p className="max-w-sm text-center text-sm text-black/45">
            Manage your notification settings
          </p>
        </div>

        <div className="mx-auto w-full max-w-[520px] px-5 pb-32 pt-12">
          <main className="flex w-full flex-col">
            <section className="w-full overflow-hidden rounded-2xl bg-white shadow-[0_1px_3px_rgba(0,0,0,0.06),0_0_0_1px_rgba(0,0,0,0.03)]">
              <div className="flex flex-col gap-1.5 px-4 py-4">
                <h2 className="text-[15px] font-medium leading-none text-black/85">
                  General
                </h2>

                <p className="text-sm text-black/45">
                  Choose how Bantico can notify you.
                </p>
              </div>

              <div className="border-t border-black/[0.06]">
                <div className="flex items-center justify-between gap-6 px-4 py-4">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-black/75">
                      Email notifications
                    </p>

                    <p className="mt-1 text-xs leading-[1.45] text-black/40">
                      Receive important Bantico notifications by email.
                    </p>
                  </div>

                  <NotificationToggle
                    checked={settings.email}
                    onChange={() =>
                      toggleSetting("email")
                    }
                    label="Email notifications"
                  />
                </div>

                <div className="flex items-center justify-between gap-6 border-t border-black/[0.06] px-4 py-4">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-black/75">
                      In-app notifications
                    </p>

                    <p className="mt-1 text-xs leading-[1.45] text-black/40">
                      Show notifications while you are using Bantico.
                    </p>
                  </div>

                  <NotificationToggle
                    checked={settings.inApp}
                    onChange={() =>
                      toggleSetting("inApp")
                    }
                    label="In-app notifications"
                  />
                </div>
              </div>
            </section>
          </main>
        </div>
      </div>
    </div>
  );
}
