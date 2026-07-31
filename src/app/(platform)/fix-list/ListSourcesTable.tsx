"use client";

import { ExternalLink } from "lucide-react";

type MentionedStatus = "No" | "Weak" | "Yes";

type SourceRow = {
  url: string;
  mentioned: MentionedStatus;
  mentions: number;
  usedTotal: string;
  avgCitations: string;
};

type TagTone = {
  bg: string;
  text: string;
};

const BRANDFETCH_TOKEN = "1idHhyM4UatCQKFblcg";

const MENTIONED_COLORS: Record<MentionedStatus, TagTone> = {
  No: {
    bg: "#FFE1E5",
    text: "#E11D48",
  },
  Weak: {
    bg: "#FFE3C2",
    text: "#EA580C",
  },
  Yes: {
    bg: "#DDF8DF",
    text: "#16A34A",
  },
};

const SOURCE_ROWS: SourceRow[] = [
  {
    url: "g2.com",
    mentioned: "No",
    mentions: 18,
    usedTotal: "82%",
    avgCitations: "2.1",
  },
  {
    url: "capterra.com",
    mentioned: "No",
    mentions: 14,
    usedTotal: "71%",
    avgCitations: "1.7",
  },
  {
    url: "reddit.com",
    mentioned: "Weak",
    mentions: 7,
    usedTotal: "38%",
    avgCitations: "0.8",
  },
];

function sourceInitial(url: string) {
  return url.trim().charAt(0).toUpperCase() || "•";
}

function SourceLogo({ url }: { url: string }) {
  return (
    <span className="inline-flex h-[22px] w-[22px] shrink-0 items-center justify-center overflow-hidden rounded-full border border-black/[0.08] bg-white p-[1px]">
      <img
        src={`https://cdn.brandfetch.io/domain/${url}/w/80/h/80/icon?c=${BRANDFETCH_TOKEN}`}
        alt={url}
        className="block h-full w-full rounded-full object-contain"
        draggable={false}
        onError={(event) => {
          event.currentTarget.style.display = "none";

          const fallback =
            event.currentTarget.nextElementSibling as HTMLElement | null;

          if (fallback) fallback.style.display = "inline-flex";
        }}
      />

      <span
        className="hidden h-full w-full items-center justify-center rounded-full bg-[#F4F4F4] text-[8px] font-semibold leading-none text-[#181925]"
        aria-hidden="true"
      >
        {sourceInitial(url)}
      </span>
    </span>
  );
}

function MentionedTag({ value }: { value: MentionedStatus }) {
  const color = MENTIONED_COLORS[value];

  return (
    <span
      className="inline-flex h-[22px] items-center rounded-[6px] px-2 text-[11px] font-semibold"
      style={{
        backgroundColor: color.bg,
        color: color.text,
      }}
    >
      {value}
    </span>
  );
}

export default function FixListSourcesTable() {
  return (
    <section className="rounded-[15px] border border-black/[0.06] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.035)]">
      <div className="flex items-center justify-between border-b border-black/[0.055] px-4 py-3">
        <div className="flex items-center gap-2">
          <ExternalLink size={15} strokeWidth={1.8} className="text-black/45" />

          <h3 className="text-[14px] font-semibold tracking-[-0.02em] text-[#181925]">
            Sources
          </h3>
        </div>

        <span className="text-[12px] font-medium tracking-[-0.01em] text-black/34">
          Not mentioning your brand
        </span>
      </div>

      <div className="grid grid-cols-[1.3fr_0.55fr_0.55fr_0.65fr_0.65fr] border-b border-black/[0.045] bg-[#FAFAFA] px-4 py-2 text-[11px] font-semibold uppercase tracking-[0.055em] text-black/34">
        <div>URL</div>
        <div>Mentioned</div>
        <div>Mentions</div>
        <div>Used total</div>
        <div>Avg. citations</div>
      </div>

      <div>
        {SOURCE_ROWS.map((row) => (
          <div
            key={row.url}
            className="grid grid-cols-[1.3fr_0.55fr_0.55fr_0.65fr_0.65fr] items-center border-b border-black/[0.035] px-4 py-3 last:border-b-0"
          >
            <div className="flex min-w-0 items-center gap-2">
              <SourceLogo url={row.url} />

              <span className="truncate text-[13px] font-medium tracking-[-0.01em] text-[#181925]">
                {row.url}
              </span>
            </div>

            <div>
              <MentionedTag value={row.mentioned} />
            </div>

            <div className="text-[13px] font-medium tracking-[-0.01em] text-[#181925]">
              {row.mentions}
            </div>

            <div className="text-[13px] font-medium tracking-[-0.01em] text-[#181925]">
              {row.usedTotal}
            </div>

            <div className="text-[13px] font-medium tracking-[-0.01em] text-[#181925]">
              {row.avgCitations}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}