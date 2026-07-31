"use client";

import React from "react";
import Image from "next/image";

const LOGOS = [
  { name: "Apollo", src: "/Apollo.svg" },
  { name: "Clay", src: "/Clay.png" },
  { name: "Instantly", src: "/instantly.svg" },
  { name: "Lemlist", src: "/lemlist.svg" },
  { name: "HubSpot", src: "/hubspot.svg" },
  { name: "Google Sheets", src: "/google-sheets3.svg" },
  { name: "LinkedIn", src: "/linkedin.svg" },
  { name: "Smartlead", src: "/smartlead.png" },
];

function LogoItem({ logo }: { logo: (typeof LOGOS)[number] }) {
  return (
    <div className="flex shrink-0 flex-col items-center gap-2">
      <div
        className="relative flex h-10 w-[120px] shrink-0 items-center justify-center opacity-45 grayscale transition duration-200 hover:opacity-80"
        aria-label={logo.name}
      >
        <Image
          src={logo.src}
          alt={logo.name}
          fill
          className="object-contain"
          sizes="120px"
        />
      </div>

      <span className="font-sans text-[13px] text-[#8A8A82]">
        {logo.name}
      </span>
    </div>
  );
}

export default function OutreachStackLogos() {
  return (
    <section className="w-full overflow-hidden bg-white px-4 py-8 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-[1180px] overflow-hidden">
        <h2 className="font-sans text-center text-[24px] font-normal tracking-[-0.01em] text-[#8A8A82]">
          Works with your existing outreach stack
        </h2>

        <div className="relative mt-10 overflow-hidden">
          {/* Left fade */}
          <div className="pointer-events-none absolute bottom-0 left-0 top-0 z-10 w-20 bg-gradient-to-r from-white via-white/90 to-transparent sm:w-28" />

          {/* Right fade */}
          <div className="pointer-events-none absolute bottom-0 right-0 top-0 z-10 w-20 bg-gradient-to-l from-white via-white/90 to-transparent sm:w-28" />

          <div className="logo-marquee flex w-max items-center">
            <div className="flex shrink-0 items-center gap-10 pr-10 sm:gap-14 sm:pr-14 lg:gap-16 lg:pr-16">
              {LOGOS.map((logo) => (
                <LogoItem key={`first-${logo.name}`} logo={logo} />
              ))}
            </div>

            <div
              aria-hidden="true"
              className="flex shrink-0 items-center gap-10 pr-10 sm:gap-14 sm:pr-14 lg:gap-16 lg:pr-16"
            >
              {LOGOS.map((logo) => (
                <LogoItem key={`second-${logo.name}`} logo={logo} />
              ))}
            </div>
          </div>
        </div>
      </div>

      <style jsx>{`
        .logo-marquee {
          animation: outreach-logo-marquee 26s linear infinite;
          will-change: transform;
        }

        .logo-marquee:hover {
          animation-play-state: paused;
        }

        @keyframes outreach-logo-marquee {
          from {
            transform: translateX(0);
          }

          to {
            transform: translateX(-50%);
          }
        }
      `}</style>
    </section>
  );
}