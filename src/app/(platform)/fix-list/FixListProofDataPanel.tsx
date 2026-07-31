"use client";

import React from "react";
import { motion } from "framer-motion";
import { ListChecks } from "lucide-react";

export type FixListProofRow = {
  label: string;
  value: string | number;
  width?: number;
};

const BRANDFETCH_TOKEN = "1idHhyM4UatCQKFblcg";
const BAR_EASE = [0.22, 1, 0.36, 1] as const;

function isProjectRow(label: string) {
  const normalized = label.toLowerCase();

  return (
    normalized.includes("homepage") ||
    normalized.includes("home page") ||
    normalized.includes("website") ||
    normalized.includes("product page") ||
    normalized.includes("product") ||
    normalized.includes("wording") ||
    normalized.includes("prompt examples") ||
    normalized.includes("source gap repair")
  );
}

function getLogoDomain(label: string) {
  const normalized = label.toLowerCase();

  if (normalized.includes("g2")) return "g2.com";
  if (normalized.includes("capterra")) return "capterra.com";
  if (normalized.includes("growthmemo")) return "growthmemo.com";
  if (normalized.includes("reddit")) return "reddit.com";
  if (normalized.includes("linkedin")) return "linkedin.com";
  if (normalized.includes("peec")) return "peec.ai";
  if (normalized.includes("profound")) return "tryprofound.com";
  if (normalized.includes("athenahq")) return "athenahq.ai";
  if (normalized.includes("otterly")) return "otterly.ai";
  if (normalized.includes("semrush")) return "semrush.com";

  return null;
}

function proofInitial(label: string) {
  const clean = label.trim();

  if (!clean) return "•";

  const words = clean
    .split(" ")
    .map((word) => word.trim())
    .filter(Boolean);

  if (words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase();
  }

  return clean.charAt(0).toUpperCase();
}

function BanticoMark({ size = 12 }: { size?: number }) {
  const cell = Math.max(3, Math.round(size * 0.42));
  const gap = Math.max(1, Math.round(size * 0.08));

  return (
    <span
      className="relative block shrink-0"
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <span
        className="absolute rounded-[3px] bg-[#FC00DF]"
        style={{ left: 0, top: 0, width: cell, height: cell }}
      />
      <span
        className="absolute rounded-[3px] bg-[#FC00DF]"
        style={{ left: cell + gap, top: 0, width: cell, height: cell }}
      />
      <span
        className="absolute rounded-[3px] bg-[#FC00DF]"
        style={{ left: 0, top: cell + gap, width: cell, height: cell }}
      />
      <span
        className="absolute rounded-[3px] bg-[#FC00DF]"
        style={{
          left: cell + gap,
          top: cell + gap,
          width: cell,
          height: cell,
          opacity: 0.78,
        }}
      />
    </span>
  );
}

function ProjectLogo({
  projectName,
  projectLogoDomain,
  projectLogoSrc,
}: {
  projectName: string;
  projectLogoDomain?: string | null;
  projectLogoSrc?: string | null;
}) {
  const src =
    projectLogoSrc ??
    (projectLogoDomain
      ? `https://cdn.brandfetch.io/domain/${projectLogoDomain}/w/80/h/80/icon?c=${BRANDFETCH_TOKEN}`
      : null);

  if (!src) {
    return <BanticoMark size={12} />;
  }

  return (
    <>
      <img
        src={src}
        alt={projectName}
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
        className="hidden h-full w-full items-center justify-center rounded-full text-[8px] font-semibold leading-none text-[#181925]"
        aria-hidden="true"
      >
        {proofInitial(projectName)}
      </span>
    </>
  );
}

function ProofLogo({
  label,
  projectName,
  projectLogoDomain,
  projectLogoSrc,
}: {
  label: string;
  projectName: string;
  projectLogoDomain?: string | null;
  projectLogoSrc?: string | null;
}) {
  const domain = getLogoDomain(label);
  const useProjectLogo = isProjectRow(label);

  return (
    <span className="inline-flex h-[22px] w-[22px] min-h-[22px] min-w-[22px] shrink-0 items-center justify-center overflow-hidden rounded-full border border-black/[0.08] bg-white p-[1px]">
      {useProjectLogo ? (
        <ProjectLogo
          projectName={projectName}
          projectLogoDomain={projectLogoDomain}
          projectLogoSrc={projectLogoSrc}
        />
      ) : domain ? (
        <>
          <img
            src={`https://cdn.brandfetch.io/domain/${domain}/w/80/h/80/icon?c=${BRANDFETCH_TOKEN}`}
            alt={label}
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
            className="hidden h-full w-full items-center justify-center rounded-full text-[8px] font-semibold leading-none text-[#181925]"
            aria-hidden="true"
          >
            {proofInitial(label)}
          </span>
        </>
      ) : (
        <span className="inline-flex h-full w-full items-center justify-center rounded-full bg-[#F4F4F4] text-[8px] font-semibold leading-none text-[#181925]">
          {proofInitial(label)}
        </span>
      )}
    </span>
  );
}

function ProofBarList({
  rows,
  projectName,
  projectLogoDomain,
  projectLogoSrc,
}: {
  rows: FixListProofRow[];
  projectName: string;
  projectLogoDomain?: string | null;
  projectLogoSrc?: string | null;
}) {
  return (
    <div className="space-y-2.5">
      {rows.map((row, index) => (
        <div
          key={row.label}
          className="grid grid-cols-[1fr_72px] items-center gap-3"
        >
          <div className="relative min-w-0 overflow-hidden rounded-[8px] bg-transparent">
            <motion.div
              className="absolute inset-y-0 left-0 rounded-[8px] bg-black/[0.045]"
              initial={{ width: "0%" }}
              animate={{ width: `${row.width ?? 50}%` }}
              transition={{
                duration: 0.72,
                ease: BAR_EASE,
                delay: 0.08 + index * 0.06,
              }}
            />

            <div className="relative z-10 flex h-[31px] min-w-0 items-center gap-2 px-3">
              <ProofLogo
                label={row.label}
                projectName={projectName}
                projectLogoDomain={projectLogoDomain}
                projectLogoSrc={projectLogoSrc}
              />

              <span className="truncate text-[12px] font-medium tracking-[-0.01em] text-[#181925]/80">
                {row.label}
              </span>
            </div>
          </div>

          <div className="text-right text-[12px] font-semibold tracking-[-0.01em] text-[#181925]">
            {row.value}
          </div>
        </div>
      ))}
    </div>
  );
}

export default function FixListProofDataPanel({
  rows,
  projectName = "Bantico",
  projectLogoDomain = null,
  projectLogoSrc = null,
}: {
  rows: FixListProofRow[];
  projectName?: string;
  projectLogoDomain?: string | null;
  projectLogoSrc?: string | null;
}) {
  return (
    <section className="rounded-[15px] border border-black/[0.06] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.035)]">
      <div className="flex items-center justify-between border-b border-black/[0.055] px-4 py-3">
        <div className="flex items-center gap-2">
          <ListChecks size={15} strokeWidth={1.8} className="text-black/45" />

          <h3 className="text-[14px] font-semibold tracking-[-0.02em] text-[#181925]">
            Proof data
          </h3>
        </div>

        <span className="text-[12px] font-medium tracking-[-0.01em] text-black/34">
          Signals behind this group
        </span>
      </div>

      <div className="p-4">
        <ProofBarList
          rows={rows}
          projectName={projectName}
          projectLogoDomain={projectLogoDomain}
          projectLogoSrc={projectLogoSrc}
        />
      </div>
    </section>
  );
}