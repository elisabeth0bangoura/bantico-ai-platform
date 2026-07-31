"use client";

import { MessagesSquare, type LucideIcon } from "lucide-react";

type SubredditRow = {
  label: string;
  value: number;
};

function RedditLogo() {
  return (
    <span className="inline-flex h-[22px] w-[22px] min-h-[22px] min-w-[22px] shrink-0 items-center justify-center overflow-hidden rounded-full border border-black/[0.10] bg-white">
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        aria-hidden="true"
        className="block shrink-0"
      >
        <circle cx="12" cy="12" r="12" fill="#FF4500" />

        <path
          d="M18.42 10.53a2.08 2.08 0 0 0-3.05-.49c-1.02-.68-2.29-1.09-3.68-1.15l.63-2.96 2.06.43a1.52 1.52 0 1 0 .18-.86l-2.5-.53a.5.5 0 0 0-.59.39l-.75 3.52c-1.43.04-2.74.46-3.79 1.15a2.08 2.08 0 0 0-3.24 1.7c0 .63.28 1.2.72 1.58-.03.18-.04.36-.04.55 0 2.77 3.4 5.02 7.6 5.02s7.6-2.25 7.6-5.02c0-.18-.02-.36-.04-.53.46-.39.75-.97.75-1.6 0-.44-.14-.85-.36-1.2Z"
          fill="#FFFFFF"
        />

        <circle cx="8.85" cy="13.28" r="1.12" fill="#FF4500" />
        <circle cx="15.15" cy="13.28" r="1.12" fill="#FF4500" />

        <path
          d="M8.9 15.63c.78.72 1.82 1.08 3.1 1.08s2.32-.36 3.1-1.08"
          fill="none"
          stroke="#FF4500"
          strokeWidth="1.15"
          strokeLinecap="round"
        />

        <circle cx="16.08" cy="5.39" r="0.76" fill="#FFFFFF" />
      </svg>
    </span>
  );
}

function SectionHeader({
  title,
  description,
  action,
  Icon,
}: {
  title: string;
  description?: string;
  action?: string;
  Icon?: LucideIcon;
}) {
  return (
    <div className="mb-4 flex items-start justify-between gap-4">
      <div className="flex min-w-0 items-start gap-2">
        {Icon ? (
          <Icon
            className="mt-[2px] h-4 w-4 shrink-0 text-black/38"
            strokeWidth={1.8}
          />
        ) : null}

        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold tracking-[-0.025em] text-[#181925]">
            {title}
          </h2>

          {description ? (
            <p className="mt-1 text-[13px] font-medium leading-5 tracking-[-0.01em] text-black/42">
              {description}
            </p>
          ) : null}
        </div>
      </div>

      {action ? (
        <button
          type="button"
          className="shrink-0 text-[12px] font-semibold tracking-[-0.01em] text-black/38 transition hover:text-[#181925]"
        >
          {action}
        </button>
      ) : null}
    </div>
  );
}

export default function WhereYouPerformBest() {
  const rows: SubredditRow[] = [
    {
      label: "r/SaaS",
      value: 48,
    },
    {
      label: "r/startups",
      value: 39,
    },
    {
      label: "r/Entrepreneur",
      value: 31,
    },
    {
      label: "r/marketing",
      value: 27,
    },
    {
      label: "r/smallbusiness",
      value: 22,
    },
    {
      label: "r/sales",
      value: 18,
    },
    {
      label: "r/GrowthHacking",
      value: 14,
    },
    {
      label: "r/indiebiz",
      value: 9,
    },
  ];

  const maxValue = Math.max(...rows.map((row) => row.value), 1);

  return (
    <div className="h-full rounded-[15px] border border-black/[0.06] bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.035)]">
      <SectionHeader
        title="Top subreddits"
        description="Where your tracked conversations happen."
        Icon={MessagesSquare}
      />

      <div className="space-y-1">
        {rows.map((row) => {
          const width = Math.max(
            5,
            Math.round((row.value / maxValue) * 100),
          );

          return (
            <div key={row.label} className="relative h-[31px]">
              <div
                className="absolute left-0 top-0 h-full rounded-[7px] bg-[#F5F5F5]"
                style={{ width: `${width}%` }}
              />

              <div className="relative z-10 flex h-full items-center justify-between gap-4">
                <div className="flex min-w-0 items-center gap-2.5 px-3">
                  <RedditLogo />

                  <span className="truncate text-[13px] font-semibold tracking-[-0.01em] text-[#181925]">
                    {row.label}
                  </span>
                </div>

                <span className="shrink-0 text-[13px] font-semibold tracking-[-0.01em] text-black/45">
                  {row.value}%
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}