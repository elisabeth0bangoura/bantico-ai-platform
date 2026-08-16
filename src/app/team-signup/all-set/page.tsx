"use client";

import React from "react";
import { ArrowUpRight, ArrowRight } from "lucide-react";
import { useRouter } from "next/navigation";

const RESOURCE_LINKS = [
  {
    label: "Getting started with Bantico",
    href: "/help/getting-started",
  },
  {
    label: "Organizing relationships in Bantico",
    href: "/help/relationships",
  },
  {
    label: "Discovering opportunities from conversations",
    href: "/help/opportunities",
  },
  {
    label: "Managing follow-ups and tasks",
    href: "/help/follow-ups",
  },
];

export default function TeamAllSetPage() {
  const router = useRouter();

  function handleContinue() {
    router.replace("/discover");
  }

  return (
    <div
      className="relative min-h-screen bg-[#F5F5F5] text-[#6D6F76]"
      style={{
        fontFamily:
          'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
      }}
    >
      {/* Finished state — no onboarding progress anymore */}
      <div className="absolute top-0 z-40 flex h-[40px] w-full items-center px-[14px]">
        <span
          className="flex h-5 w-5 shrink-0 items-center justify-center overflow-hidden"
          style={{
            width: 20,
            height: 20,
            minWidth: 20,
            minHeight: 20,
            maxWidth: 20,
            maxHeight: 20,
          }}
        >
          <img
            src="/Bantico_logo.svg"
            alt="Bantico"
            width={20}
            height={20}
            className="block h-5 w-5 object-contain"
            draggable={false}
          />
        </span>
      </div>

      <main className="flex min-h-screen items-center justify-center px-6 py-16">
        <section className="w-full max-w-[480px]">
          <div className="mb-5">
            <h1 className="text-[24px] font-[500] leading-[1.25] tracking-[-0.03em] text-[#27282D]">
              You&apos;re all set
            </h1>

            <p className="mt-2 max-w-[455px] text-[15px] leading-[1.45] text-[#7A7C82]">
              Your Bantico workspace is ready. You can now discover relevant
              conversations, organize relationships, preserve context, and
              keep track of follow-ups.
            </p>
          </div>

          <div className="flex flex-col gap-[7px]">
            {RESOURCE_LINKS.map((item) => (
              <a
                key={item.label}
                href={item.href}
                className="group flex min-h-[42px] items-center justify-between rounded-md border-[0.5px] border-[#D7D8DB] bg-transparent px-[14px] text-[15px] text-[#6B6D73] transition hover:border-[#BCBEC2] hover:bg-black/[0.015] hover:text-[#2D2E33]"
              >
                <span>{item.label}</span>

                <ArrowUpRight
                  className="h-[15px] w-[15px] shrink-0 text-[#A3A5AA] transition group-hover:text-[#5B5D62]"
                  strokeWidth={1.8}
                />
              </a>
            ))}
          </div>

          <button
            type="button"
            onClick={handleContinue}
            className="mt-5 inline-flex h-[44px] w-full items-center justify-center gap-2 rounded-md border-[0.5px] border-black bg-black px-[14px] text-[15px] font-[500] text-white shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition hover:bg-[#171717] active:scale-[0.995]"
          >
            Continue to Bantico
            <ArrowRight
              className="h-[15px] w-[15px]"
              strokeWidth={1.9}
            />
          </button>
        </section>
      </main>
    </div>
  );
}
