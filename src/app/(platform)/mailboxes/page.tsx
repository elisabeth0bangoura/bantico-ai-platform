"use client";

import { Zap } from "lucide-react";
import type { CSSProperties } from "react";

const REPLY_CLASSIFICATIONS = [
  {
    label: "Interested",
    color: "#16a34a",
  },
  {
    label: "Not interested",
    color: "#dc2626",
  },
  {
    label: "Out of office",
    color: "#d97706",
  },
  {
    label: "Maybe later",
    color: "#2563eb",
  },
  {
    label: "Answered",
    color: "#7c3aed",
  },
  {
    label: "Unclassified",
    color: "#6b7280",
  },
];

const pageVariables = {
  "--accent": "#7ed957",
  "--accent-strong": "#5cb83a",
  "--accent-soft": "rgba(126,217,87,0.14)",
  "--side-pad": "max(9%, calc((100% - 1334px) / 2))",
  "--bg": "#f5f5f4",
  "--bg-soft": "#fafaf9",
  "--card-bg": "#ffffff",
  "--card-bg-soft": "#fafaf9",
  "--text-primary": "#171717",
  "--text-secondary": "#6b7280",
  "--border": "#e5e7eb",
  "--border-strong": "#d4d4d8",
  "--shadow-sm": "0 1px 2px rgba(0,0,0,0.04)",
  "--shadow-md": "0 8px 24px rgba(17,24,39,0.06)",
  "--radius-lg": "20px",
  "--radius-md": "14px",
  "--radius-sm": "12px",
} as CSSProperties;

function StatusDot({
  color,
  size = 8,
}: {
  color: string;
  size?: number;
}) {
  return (
    <span
      aria-hidden="true"
      className="inline-block shrink-0 rounded-full"
      style={{
        width: size,
        height: size,
        backgroundColor: color,
      }}
    />
  );
}

function CreditsPill() {
  return (
    <button
      type="button"
      aria-label="Available credits: 9"
      className="
        absolute
        left-1/2
        top-6
        z-20
        inline-flex
        h-[36px]
        -translate-x-1/2
        items-center
        gap-2
        rounded-full
        border
        border-[#e2e8e4]
        bg-white
        py-[3px]
        pl-[3px]
        pr-3
        shadow-[0_1px_2px_rgba(0,0,0,0.02)]
      "
    >
      <span
        className="
          grid
          h-[28px]
          w-[28px]
          place-items-center
          rounded-full
          bg-[var(--accent)]
          text-white
        "
      >
        <Zap size={15} fill="currentColor" strokeWidth={1.5} />
      </span>

      <span className="text-[12px] font-semibold text-[#26342c]">9</span>
    </button>
  );
}

function MailWorkspaceIntro() {
  return (
    <section
      className="
        flex
        h-full
        w-full
        items-center
        justify-center
        overflow-y-auto
        bg-white
        px-6
        py-20
        sm:px-8
        lg:px-16
      "
    >
      <div
        className="
          mx-auto
          flex
          w-full
          max-w-[550px]
          flex-col
        "
      >
        <h1
          className="
            m-0
            text-[30px]
            font-light
            leading-[1.15]
            tracking-[-0.025em]
            text-[var(--accent)]
            sm:text-[34px]
          "
        >
          Your Mail Workspace
        </h1>

        <div className="mb-5 mt-2 h-[2px] w-[72px] bg-[#111a14]" />

        <p
          className="
            mb-7
            text-[14px]
            font-light
            leading-[1.75]
            text-[#111a14]
          "
        >
          Connect Gmail, Outlook, or any domain mail and manage everything from
          one place — signatures, sending limits, and a default sender per
          mailbox. New mailboxes warm up automatically over 30 days so your
          emails reach the inbox, not spam. Replies land here sorted by intent,
          and a full sending calendar shows you exactly what went out across
          every campaign.
        </p>

        <p
          className="
            mb-3
            text-[11px]
            font-semibold
            uppercase
            tracking-[1.2px]
            text-[#9aaa9f]
          "
        >
          Reply classifications
        </p>

        <div className="mb-10 flex flex-wrap gap-x-[22px] gap-y-[10px]">
          {REPLY_CLASSIFICATIONS.map((classification) => (
            <div
              key={classification.label}
              className="flex items-center gap-2"
            >
              <StatusDot color={classification.color} size={8} />

              <span className="text-[13px] text-[#374151]">
                {classification.label}
              </span>
            </div>
          ))}
        </div>

        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            className="
              min-h-[40px]
              rounded-[9px]
              border-0
              bg-[#9ca3af]
              px-7
              py-3
              text-[13px]
              font-semibold
              text-white
              transition-opacity
              hover:opacity-90
            "
          >
            Go back
          </button>

          <button
            type="button"
            className="
              min-h-[40px]
              rounded-[9px]
              border-0
              bg-[var(--accent)]
              px-7
              py-3
              text-[13px]
              font-semibold
              text-white
              transition-colors
              hover:bg-[var(--accent-strong)]
            "
          >
            Upgrade to add a mailbox
          </button>
        </div>
      </div>
    </section>
  );
}

export default function MailboxesPage() {
  return (
    <main
      style={pageVariables}
      className="
        relative
        h-screen
        w-full
        overflow-hidden
        bg-white
        font-[var(--font-averta),var(--font-satoshi),system-ui,sans-serif]
        text-[var(--text-primary)]
      "
    >
  
      <MailWorkspaceIntro />
    </main>
  );
}