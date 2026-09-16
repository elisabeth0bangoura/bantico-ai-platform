"use client";

import React, { useState } from "react";
import { ExternalLink } from "lucide-react";

function RedditIcon() {
  return (
    <div className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-md border-[0.5px] border-black/[0.10] bg-white">
      <svg
        viewBox="0 0 64 64"
        aria-hidden="true"
        className="h-[22px] w-[22px]"
      >
        <circle cx="32" cy="32" r="30" fill="#FF4500" />
        <path
          d="M46.4 29.4c-1.5 0-2.8.6-3.8 1.6-2.6-1.8-6.1-2.9-10-3.1l2.1-9.7 6.7 1.4a4.2 4.2 0 1 0 .6-2.8l-8.1-1.7a1.4 1.4 0 0 0-1.7 1.1l-2.5 11.6c-3.8.3-7.3 1.4-10 3.2a5.4 5.4 0 1 0-5.8 8.8c-.1.5-.2 1-.2 1.6 0 7.6 8.2 13.8 18.3 13.8s18.3-6.2 18.3-13.8c0-.5-.1-1.1-.2-1.6a5.4 5.4 0 0 0-3.7-10.4Z"
          fill="white"
        />
        <circle cx="25.3" cy="40.3" r="2.8" fill="#FF4500" />
        <circle cx="38.7" cy="40.3" r="2.8" fill="#FF4500" />
        <path
          d="M25.6 46.3c1.8 1.7 4 2.5 6.4 2.5s4.7-.8 6.4-2.5"
          fill="none"
          stroke="#FF4500"
          strokeLinecap="round"
          strokeWidth="2.2"
        />
        <circle cx="45.4" cy="17.8" r="2.1" fill="white" />
      </svg>
    </div>
  );
}

export default function IntegrationsPage() {
  const [connected, setConnected] = useState(false);
  const [busy, setBusy] = useState(false);

  async function handleRedditAction() {
    if (busy) return;

    setBusy(true);

    try {
      if (connected) {
        // Replace with your existing Reddit disconnect logic.
        await Promise.resolve();
        setConnected(false);
      } else {
        // Replace with your existing Reddit connect / OAuth logic.
        await Promise.resolve();
        setConnected(true);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="relative min-h-screen w-full bg-[#f6f6f6]">
      <div className="min-h-screen w-full overflow-y-auto bg-[#f6f6f6]">
        <div className="mx-auto flex w-full max-w-[850px] flex-col px-6 pb-[120px] pt-[72px]">
          <div className="flex h-full max-w-[800px] flex-col">
            <header className="mb-6 flex flex-col gap-1 px-1.5">
              <h2 className="m-0 text-[24px] font-[500] leading-[1.29] tracking-[-0.0125em] text-black/85">
                Integrations
              </h2>

              <p className="m-0 text-[13px] font-[425] leading-[1.38] text-black/50">
                Connect Reddit to bring conversations, opportunities, and
                relationship context into Bantico.
              </p>
            </header>

            <div className="flex flex-col">
              <div className="flex min-h-[58px] flex-col gap-3 rounded-lg border-[0.5px] border-black/[0.12] bg-white/[0.44] px-4 py-3 md:flex-row md:items-center md:justify-between md:gap-4">
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <RedditIcon />

                  <div className="flex min-w-0 flex-1 flex-col space-y-[2px]">
                    <div className="flex items-center gap-2">
                      <span className="text-[13px] font-[500] leading-[1.38] text-black/85">
                        Reddit
                      </span>

                      {connected ? (
                        <span className="rounded-full bg-[#918DEF]/10 px-2 py-[2px] text-[11px] font-[500] text-[#726DDE]">
                          Connected
                        </span>
                      ) : null}
                    </div>

                    <div className="text-[12px] font-[425] leading-[1.4] text-black/50">
                      {connected
                        ? "Your Reddit account is connected to this workspace."
                        : "Connect Reddit to discover conversations, track opportunities, and keep relationship context in sync."}
                    </div>
                  </div>
                </div>

                <div className="flex shrink-0 items-center justify-end">
                  <button
                    type="button"
                    onClick={() => void handleRedditAction()}
                    disabled={busy}
                    className={[
                      "inline-flex h-7 min-w-0 items-center justify-center gap-1 rounded-md border-[0.5px] px-2.5 text-[12px] font-[500] outline-none transition",
                      "disabled:cursor-default disabled:opacity-50",
                      "border-black/[0.08] bg-white text-black/75 shadow-none hover:bg-[#fafafa]",
                    ].join(" ")}
                  >
                    <span>
                      {busy
                        ? "Please wait…"
                        : connected
                          ? "Disconnect"
                          : "Connect"}
                    </span>

                    {!connected && !busy ? (
                      <ExternalLink
                        aria-hidden="true"
                        className="h-[13px] w-[13px]"
                        strokeWidth={1.8}
                      />
                    ) : null}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
