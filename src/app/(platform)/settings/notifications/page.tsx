"use client";

import React, { useState } from "react";
import { Check, ChevronDown } from "lucide-react";

type Channel = "email" | "inApp";

type NotificationPreference = {
  email: boolean;
  inApp: boolean;
};

type NotificationKey =
  | "newRedditMessage"
  | "newWatchlistPost"
  | "highIntentOpportunity"
  | "trackedSearchResult"
  | "followUpDue"
  | "taskDue"
  | "taskAssigned";

type NotificationRow = {
  key: NotificationKey;
  title: string;
  description: string;
  reminderSelect?: boolean;
};

type NotificationSection = {
  title: string;
  rows: NotificationRow[];
};

const SECTIONS: NotificationSection[] = [
  {
    title: "Reddit",
    rows: [
      {
        key: "newRedditMessage",
        title: "New Reddit message",
        description:
          "Get notified when a connected Reddit account receives a new conversation message.",
      },
      {
        key: "newWatchlistPost",
        title: "New post from a watchlist",
        description:
          "Get notified when someone you are watching publishes a new Reddit post.",
      },
    ],
  },
  {
    title: "Opportunities",
    rows: [
      {
        key: "highIntentOpportunity",
        title: "High-intent opportunity",
        description:
          "Get notified when Bantico finds a Reddit conversation with strong buying intent.",
      },
      {
        key: "trackedSearchResult",
        title: "New tracked search result",
        description:
          "Get notified when a tracked Reddit search finds a new relevant conversation.",
      },
    ],
  },
  {
    title: "Follow-ups",
    rows: [
      {
        key: "followUpDue",
        title: "Follow-up reminders",
        description:
          "Get notified when a relationship is due for a follow-up.",
        reminderSelect: true,
      },
    ],
  },
  {
    title: "Tasks",
    rows: [
      {
        key: "taskDue",
        title: "Due date reminders",
        description: "Get notified before a task is due.",
        reminderSelect: true,
      },
      {
        key: "taskAssigned",
        title: "Task assigned to you",
        description: "Get notified when someone assigns you a task.",
      },
    ],
  },
];

const INITIAL_PREFERENCES: Record<
  NotificationKey,
  NotificationPreference
> = {
  newRedditMessage: {
    email: true,
    inApp: true,
  },
  newWatchlistPost: {
    email: false,
    inApp: true,
  },
  highIntentOpportunity: {
    email: true,
    inApp: true,
  },
  trackedSearchResult: {
    email: false,
    inApp: true,
  },
  followUpDue: {
    email: true,
    inApp: true,
  },
  taskDue: {
    email: false,
    inApp: true,
  },
  taskAssigned: {
    email: true,
    inApp: true,
  },
};

function NotificationCheckbox({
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
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      onClick={onChange}
      className={[
        "relative inline-flex h-4 w-4 shrink-0 items-center justify-center overflow-hidden rounded-[4px] border transition",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-black/10",
        checked
          ? "border-[#918DEF] bg-[#918DEF] text-white"
          : "border-black/[0.18] bg-transparent hover:border-black/35",
      ].join(" ")}
    >
      {checked ? (
        <Check className="h-[12px] w-[12px]" strokeWidth={2.4} />
      ) : null}
    </button>
  );
}

function ReminderSelect() {
  const [value, setValue] = useState("24h");

  return (
    <div className="relative w-[112px]">
      <select
        value={value}
        onChange={(event) => setValue(event.target.value)}
        className="h-7 w-full appearance-none rounded-md border-[0.5px] border-black/[0.12] bg-transparent pl-2 pr-7 text-[12px] font-[425] text-black/70 outline-none transition hover:border-black/20 hover:bg-black/[0.015] focus:border-black/25"
      >
        <option value="1h">1h before</option>
        <option value="3h">3h before</option>
        <option value="24h">24h before</option>
        <option value="48h">48h before</option>
      </select>

      <ChevronDown
        aria-hidden="true"
        className="pointer-events-none absolute right-2 top-1/2 h-3 w-3 -translate-y-1/2 text-black/35"
        strokeWidth={1.8}
      />
    </div>
  );
}

export default function NotificationSettingsPage() {
  const [preferences, setPreferences] =
    useState(INITIAL_PREFERENCES);

  function togglePreference(
    key: NotificationKey,
    channel: Channel,
  ) {
    setPreferences((current) => ({
      ...current,
      [key]: {
        ...current[key],
        [channel]: !current[key][channel],
      },
    }));

    // Add your Firestore save here if you want changes to persist immediately.
  }

  return (
    <div className="relative min-h-screen w-full bg-[#f6f6f6]">
      <div className="min-h-screen w-full overflow-y-auto bg-[#f6f6f6]">
        <div className="mx-auto flex w-full max-w-[850px] flex-col px-6 pb-[120px] pt-[72px]">
          <div className="flex h-full max-w-[800px] flex-col">
            <header className="mb-9 flex flex-col gap-1 px-1.5">
              <h2 className="m-0 text-[24px] font-[500] leading-[1.29] tracking-[-0.0125em] text-black/85">
                Notifications
              </h2>

              <p className="m-0 text-[13px] font-[425] leading-[1.38] text-black/50">
                Choose how Bantico notifies you about Reddit
                conversations, opportunities, relationships, and tasks.
              </p>
            </header>

            {SECTIONS.map((section, sectionIndex) => (
              <section
                key={section.title}
                className={
                  sectionIndex === SECTIONS.length - 1
                    ? ""
                    : "mb-8"
                }
              >
                <div className="flex items-center justify-between gap-4 pb-2.5">
                  <div className="pl-1.5 text-[13px] font-[500] leading-[1.38] text-black/85">
                    {section.title}
                  </div>

                  <div className="mr-4 grid grid-cols-[112px_60px_60px] items-center">
                    <div />
                    <div className="flex items-center justify-end pr-0.5 text-[12px] font-[425] text-black/50">
                      Email
                    </div>
                    <div className="flex items-center justify-end pr-0.5 text-[12px] font-[425] text-black/50">
                      In-app
                    </div>
                  </div>
                </div>

                <div className="overflow-hidden rounded-lg border-[0.5px] border-black/[0.12]">
                  {section.rows.map((row, rowIndex) => {
                    const preference =
                      preferences[row.key];

                    return (
                      <div
                        key={row.key}
                        className={[
                          "flex min-h-[64px] items-center justify-between gap-4 bg-white/[0.44] px-4 py-3",
                          rowIndex !== section.rows.length - 1
                            ? "border-b-[0.5px] border-black/[0.10]"
                            : "",
                        ].join(" ")}
                      >
                        <div className="flex min-w-0 flex-1 flex-col space-y-[2px]">
                          <div className="text-[13px] font-[500] leading-[1.38] text-black/85">
                            {row.title}
                          </div>

                          <div className="max-w-[500px] text-[12px] font-[425] leading-[1.4] text-black/50">
                            {row.description}
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center justify-end">
                          <div className="grid grid-cols-[112px_60px_60px] items-center">
                            <div className="flex items-center justify-start">
                              {row.reminderSelect ? (
                                <ReminderSelect />
                              ) : null}
                            </div>

                            <div className="flex items-center justify-end pr-0.5">
                              <NotificationCheckbox
                                checked={preference.email}
                                onChange={() =>
                                  togglePreference(
                                    row.key,
                                    "email",
                                  )
                                }
                                label={`${row.title} - Email`}
                              />
                            </div>

                            <div className="flex items-center justify-end pr-0.5">
                              <NotificationCheckbox
                                checked={preference.inApp}
                                onChange={() =>
                                  togglePreference(
                                    row.key,
                                    "inApp",
                                  )
                                }
                                label={`${row.title} - In-app`}
                              />
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

