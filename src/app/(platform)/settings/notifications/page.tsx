"use client";

import React, {
  useEffect,
  useRef,
  useState,
} from "react";

import {
  Check,
  ChevronDown,
} from "lucide-react";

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

type ReminderOption = {
  value: string;
  label: string;
};

const REMINDER_OPTIONS: ReminderOption[] = [
  {
    value: "1h",
    label: "1h before",
  },
  {
    value: "3h",
    label: "3h before",
  },
  {
    value: "24h",
    label: "24h before",
  },
  {
    value: "48h",
    label: "48h before",
  },
];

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
        description:
          "Get notified before a task is due.",
        reminderSelect: true,
      },
      {
        key: "taskAssigned",
        title: "Task assigned to you",
        description:
          "Get notified when someone assigns you a task.",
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
        <Check
          className="h-[12px] w-[12px]"
          strokeWidth={2.4}
        />
      ) : null}
    </button>
  );
}

function ReminderSelect() {
  const [value, setValue] =
    useState("24h");
  const [open, setOpen] =
    useState(false);

  const rootRef =
    useRef<HTMLDivElement | null>(
      null,
    );

  const selected =
    REMINDER_OPTIONS.find(
      (option) =>
        option.value === value,
    ) || REMINDER_OPTIONS[0];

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
        event.key ===
        "Escape"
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
      className="relative w-[112px]"
    >
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label="Reminder timing"
        onClick={() =>
          setOpen(
            (current) => !current,
          )
        }
        className={[
          "flex h-7 w-full items-center justify-between rounded-md border-[0.5px] px-2 text-left text-[12px] font-[425] outline-none transition",
          open
            ? "border-[#7A74FF]/45 bg-white ring-1 ring-[#7A74FF]/10"
            : "border-black/[0.12] bg-transparent text-black/70 hover:border-black/20 hover:bg-black/[0.015]",
        ].join(" ")}
      >
        <span className="min-w-0 flex-1 truncate">
          {selected.label}
        </span>

        <ChevronDown
          aria-hidden="true"
          className={[
            "ml-2 h-3 w-3 shrink-0 text-black/35 transition-transform duration-150",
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
          aria-label="Reminder timing"
          className="absolute left-0 top-[32px] z-[140] w-[150px] overflow-hidden rounded-[8px] border border-black/[0.09] bg-white p-[4px] shadow-[0_10px_30px_rgba(0,0,0,0.10),0_2px_8px_rgba(0,0,0,0.05)]"
        >
          {REMINDER_OPTIONS.map(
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
                    setValue(
                      option.value,
                    );
                    setOpen(false);
                  }}
                  className={[
                    "flex h-[30px] w-full items-center gap-2 rounded-[5px] px-[8px] text-left text-[12px] font-[425] transition-colors",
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
                      className="h-[12px] w-[12px] shrink-0 text-[#6F6AFF]"
                      strokeWidth={
                        2
                      }
                    />
                  ) : (
                    <span className="h-[12px] w-[12px] shrink-0" />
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

export default function NotificationSettingsPage() {
  const [
    preferences,
    setPreferences,
  ] =
    useState(
      INITIAL_PREFERENCES,
    );

  function togglePreference(
    key: NotificationKey,
    channel: Channel,
  ) {
    setPreferences(
      (current) => ({
        ...current,
        [key]: {
          ...current[key],
          [channel]:
            !current[key][
              channel
            ],
        },
      }),
    );

    // Add your Firestore save here if you want changes to persist immediately.
  }

  return (
    <div className="relative min-h-screen w-full bg-[#f6f6f6]">
      <div className="min-h-screen w-full overflow-y-auto bg-[#f6f6f6]">
        <div className="mx-auto flex w-full max-w-[850px] flex-col px-6 pb-[120px] pt-[72px]">
          <div className="mx-auto flex h-full w-full max-w-[800px] flex-col">
            <header className="mb-9 flex flex-col gap-1 px-1.5">
              <h2 className="m-0 text-[24px] font-[500] leading-[1.29] tracking-[-0.0125em] text-black/85">
                Notifications
              </h2>

              <p className="m-0 text-[13px] font-[425] leading-[1.38] text-black/50">
                Choose how Bantico notifies you about Reddit conversations,
                opportunities, relationships, and tasks.
              </p>
            </header>

            {SECTIONS.map(
              (
                section,
                sectionIndex,
              ) => (
                <section
                  key={
                    section.title
                  }
                  className={
                    sectionIndex ===
                    SECTIONS.length -
                      1
                      ? ""
                      : "mb-8"
                  }
                >
                  <div className="flex items-center justify-between gap-4 pb-2.5">
                    <div className="pl-1.5 text-[13px] font-[500] leading-[1.38] text-black/85">
                      {
                        section.title
                      }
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

                  <div className="overflow-visible rounded-lg border-[0.5px] border-black/[0.12]">
                    {section.rows.map(
                      (
                        row,
                        rowIndex,
                      ) => {
                        const preference =
                          preferences[
                            row.key
                          ];

                        return (
                          <div
                            key={
                              row.key
                            }
                            className={[
                              "relative flex min-h-[64px] items-center justify-between gap-4 bg-white/[0.44] px-4 py-3",
                              rowIndex !==
                              section
                                .rows
                                .length -
                                1
                                ? "border-b-[0.5px] border-black/[0.10]"
                                : "",
                              rowIndex ===
                              0
                                ? "rounded-t-lg"
                                : "",
                              rowIndex ===
                              section
                                .rows
                                .length -
                                1
                                ? "rounded-b-lg"
                                : "",
                            ].join(
                              " ",
                            )}
                          >
                            <div className="flex min-w-0 flex-1 flex-col space-y-[2px]">
                              <div className="text-[13px] font-[500] leading-[1.38] text-black/85">
                                {
                                  row.title
                                }
                              </div>

                              <div className="max-w-[500px] text-[12px] font-[425] leading-[1.4] text-black/50">
                                {
                                  row.description
                                }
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
                                    checked={
                                      preference.email
                                    }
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
                                    checked={
                                      preference.inApp
                                    }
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
                      },
                    )}
                  </div>
                </section>
              ),
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
