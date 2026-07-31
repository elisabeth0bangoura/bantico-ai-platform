"use client";

import React, { useState } from "react";
import {
  ArrowUp,
  Building2,
  Check,
  ChevronDown,
  Globe2,
  Link2,
  MessageCircle,
  MoreHorizontal,
  Plus,
  Search,
  X,
} from "lucide-react";

type AccountDraft = {
  id: string;
  name: string;
  domain: string;
  status: "pending" | "created" | "dismissed";
};

const INITIAL_DRAFTS: AccountDraft[] = [
  { id: "1", name: "Sybill", domain: "sybill.ai", status: "pending" },
  { id: "2", name: "Vitally", domain: "vitally.io", status: "pending" },
  { id: "3", name: "Neuron7.ai", domain: "neuron7.ai", status: "pending" },
  { id: "4", name: "Turnstile", domain: "turnstile.ai", status: "pending" },
  { id: "5", name: "Crayon", domain: "crayon.co", status: "pending" },
  { id: "6", name: "Monk", domain: "monk.com", status: "pending" },
  { id: "7", name: "Common Room", domain: "commonroom.io", status: "pending" },
  { id: "8", name: "UserGems", domain: "usergems.com", status: "pending" },
  { id: "9", name: "Warmly", domain: "warmly.ai", status: "pending" },
  { id: "10", name: "Unify", domain: "unifygtm.com", status: "pending" },
  { id: "11", name: "Amplemarket", domain: "amplemarket.com", status: "pending" },
  { id: "12", name: "Salesforge", domain: "salesforge.ai", status: "pending" },
];

function logoUrl(domain: string) {
  return `https://cdn.brandfetch.io/domain/${encodeURIComponent(
    domain,
  )}/w/128/h/128?c=1idHhyM4UatCQKFblcg`;
}

function CompanyLogo({ name, domain }: { name: string; domain: string }) {
  const [failed, setFailed] = useState(false);

  return (
    <span
      className="relative isolate flex h-[14px] w-[14px] shrink-0 items-center justify-center overflow-hidden bg-[#f1f2f3] text-[6px] font-[600] text-[#77797d]"
      style={{ borderRadius: 4 }}
    >
      {!failed ? (
        <img
          src={logoUrl(domain)}
          alt=""
          className="h-full w-full object-contain"
          onError={() => setFailed(true)}
        />
      ) : (
        name.slice(0, 2).toUpperCase()
      )}
    </span>
  );
}

function Avatar() {
  return (
    <span
      className="grid h-[14px] w-[14px] shrink-0 place-items-center bg-[#b9bbbf] text-[7px] font-[500] leading-none text-white"
      style={{ borderRadius: "50%" }}
    >
      EB
    </span>
  );
}

function SmallIconButton({
  label,
  children,
  onClick,
}: {
  label: string;
  children: React.ReactNode;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="inline-flex h-6 w-6 items-center justify-center bg-transparent p-0 text-[#5f6165] hover:bg-black/[0.045]"
      style={{ borderRadius: 6 }}
    >
      {children}
    </button>
  );
}

function DraftCard({
  title,
  icon,
  children,
  footer,
}: {
  title: string;
  icon: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  return (
    <div
      className="w-full overflow-hidden bg-white shadow-[0_1px_2px_rgba(0,0,0,0.04)]"
      style={{
        border: "0.5px solid #d9dade",
        borderRadius: 8,
      }}
    >
      <div className="flex h-[42px] items-center px-[12px]">
        <div className="flex items-center gap-1.5">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center text-[#2f3033]">
            {icon}
          </span>
          <span className="text-[14px] font-[500] text-[#292a2d]">{title}</span>
        </div>
      </div>

      <div className="px-[6px] pb-[6px]">{children}</div>

      {footer ? (
        <div className="flex items-center justify-between gap-2 px-3 py-3">
          {footer}
        </div>
      ) : null}
    </div>
  );
}

export default function BanticoICPChatPage() {
  const [drafts, setDrafts] = useState<AccountDraft[]>(INITIAL_DRAFTS);
  const [composer, setComposer] = useState("");

  const pendingCount = drafts.filter(
    (draft) => draft.status === "pending",
  ).length;

  function setStatus(id: string, status: AccountDraft["status"]) {
    setDrafts((current) =>
      current.map((draft) => (draft.id === id ? { ...draft, status } : draft)),
    );
  }

  function createAll() {
    setDrafts((current) =>
      current.map((draft) =>
        draft.status === "pending" ? { ...draft, status: "created" } : draft,
      ),
    );
  }

  function dismissAll() {
    setDrafts((current) =>
      current.map((draft) =>
        draft.status === "pending" ? { ...draft, status: "dismissed" } : draft,
      ),
    );
  }

  return (
    <main
      className="relative flex h-[100dvh] min-h-0 w-full min-w-0 flex-col overflow-hidden bg-white text-[#1f2023]"
      style={{
        fontFamily:
          "Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
      }}
    >
      <header className="flex h-[44px] shrink-0 items-center justify-between px-[10px]">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <MessageCircle className="h-[15px] w-[15px] shrink-0 text-[#3f4145]" strokeWidth={1.8} />
          <span className="max-w-[280px] truncate text-[14px] font-[500] text-[#2c2d30]">
            find me potential customers
          </span>
          <SmallIconButton label="More">
            <MoreHorizontal className="h-[14px] w-[14px]" />
          </SmallIconButton>
        </div>

        <div className="flex items-center gap-1">
          <SmallIconButton label="Copy link">
            <Link2 className="h-[14px] w-[14px]" />
          </SmallIconButton>
          <button
            type="button"
            className="inline-flex h-7 items-center gap-1.5 bg-white px-2 text-[13px] font-[500] text-[#292a2d] hover:bg-[#f5f5f6]"
            style={{ borderRadius: 6 }}
          >
            <Plus className="h-[13px] w-[13px]" />
            New chat
          </button>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-visible">
        <div
          className="mx-auto flex w-full flex-col items-stretch px-[18px] pb-[150px] pt-[28px] text-[15px] font-[450] leading-[150%]"
          style={{ maxWidth: 716 }}
        >
          <div className="mt-[22px] flex w-full max-w-[604px] flex-col items-start gap-[12px]">
            <div className="inline-flex items-center gap-1 text-[13px] font-[450] leading-[145%] text-[#737579]">
              <SparkMark />
              Bantico
            </div>

            <p className="m-0 text-[15px] leading-[22px] text-[#27282b]">
              I found 12 potential customers that match your ICP.
            </p>

            <DraftCard
              title="Potential customers"
              icon={
                <Building2
                  className="h-[18px] w-[18px]"
                  strokeWidth={1.8}
                />
              }
              footer={
                <>
                  <button
                    type="button"
                    className="inline-flex h-6 items-center gap-1 bg-transparent px-1.5 text-[12px] font-[450] text-[#85878b] hover:bg-black/[0.04]"
                    style={{ borderRadius: 6 }}
                  >
                    Ask every time
                    <ChevronDown className="h-3 w-3" />
                  </button>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={dismissAll}
                      className="inline-flex h-6 items-center px-1.5 text-[12px] font-[450] text-[#85878b] hover:bg-black/[0.04]"
                      style={{ borderRadius: 6 }}
                    >
                      Dismiss all
                    </button>
                    <button
                      type="button"
                      onClick={createAll}
                      className="inline-flex h-6 items-center bg-white px-1.5 text-[12px] font-[500] text-[#292a2d] shadow-[0_1px_2px_rgba(0,0,0,0.08)] hover:bg-[#f5f5f6]"
                      style={{
                        border: "0.5px solid #d9dade",
                        borderRadius: 6,
                      }}
                    >
                      {pendingCount > 0 ? `Approve all ${pendingCount}` : "All reviewed"}
                    </button>
                  </div>
                </>
              }
            >
              {drafts.map((draft) => (
                <div
                  key={draft.id}
                  className={[
                    "flex h-[36px] items-center px-[6px] outline-none",
                    draft.status === "pending"
                      ? "cursor-pointer hover:bg-black/[0.035]"
                      : "opacity-45",
                  ].join(" ")}
                  style={{ borderRadius: 6 }}
                >
                  <div className="mr-1.5 flex h-6 w-6 shrink-0 items-center justify-center text-[#8b8d91]">
                    <CompanyLogo name={draft.name} domain={draft.domain} />
                  </div>

                  <div className="max-w-[40%] min-w-0 shrink-0 truncate text-[13px] font-[500] text-[#2d2e31]">
                    {draft.name}
                  </div>

                  <span className="ml-3 flex min-w-0 flex-1 items-center justify-end gap-1.5 overflow-hidden">
                    <button
                      type="button"
                      className="inline-flex h-6 min-w-0 max-w-[180px] items-center gap-1 truncate bg-transparent px-[6px] text-[12px] font-[450] text-[#333438] hover:bg-black/[0.04]"
                      style={{ borderRadius: 6 }}
                    >
                      <Globe2
                        className="h-[14px] w-[14px] shrink-0"
                        strokeWidth={1.8}
                      />
                      <span className="truncate">{draft.domain}</span>
                    </button>

                    <span className="flex h-6 w-6 shrink-0 items-center justify-center">
                      <Avatar />
                    </span>

                    <span className="ml-1 flex shrink-0 items-center gap-1">
                      <SmallIconButton
                        label="Dismiss"
                        onClick={() => setStatus(draft.id, "dismissed")}
                      >
                        <X className="h-[14px] w-[14px]" />
                      </SmallIconButton>
                      <SmallIconButton
                        label="Approve"
                        onClick={() => setStatus(draft.id, "created")}
                      >
                        <Check className="h-[14px] w-[14px]" />
                      </SmallIconButton>
                    </span>
                  </span>
                </div>
              ))}
            </DraftCard>

            <p className="m-0 text-[15px] text-[#27282b]">
              Twelve potential customers found — approve the ones you want to save.
            </p>
          </div>
        </div>
      </div>

      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex justify-center bg-gradient-to-t from-white via-white to-transparent px-[18px] pb-[16px] pt-[42px]">
        <div
          className="pointer-events-auto w-full max-w-[657px] bg-white p-[8px] shadow-[0_8px_28px_rgba(0,0,0,0.08)]"
          style={{
            border: "0.5px solid #d9dade",
            borderRadius: 10,
          }}
        >
          <textarea
            value={composer}
            onChange={(event) => setComposer(event.target.value)}
            placeholder="Ask Bantico"
            rows={1}
            className="min-h-[42px] w-full resize-none bg-transparent px-1 py-1 text-[15px] text-[#292a2d] outline-none placeholder:text-[#a1a3a7]"
          />
          <div className="flex items-center justify-between">
            <div className="flex items-center">
              <SmallIconButton label="Search">
                <Search className="h-[14px] w-[14px]" />
              </SmallIconButton>
              <SmallIconButton label="Attach">
                <Plus className="h-[14px] w-[14px]" />
              </SmallIconButton>
            </div>

            <button
              type="button"
              disabled={!composer.trim()}
              className="flex h-7 w-7 items-center justify-center bg-[#f0f1f2] text-[#b0b2b6] disabled:cursor-default"
              style={{ borderRadius: 6 }}
            >
              <ArrowUp className="h-[14px] w-[14px]" />
            </button>
          </div>
        </div>
      </div>
    </main>
  );
}

function SparkMark() {
  return (
    <svg viewBox="0 0 64 64" className="h-4 w-4 shrink-0 fill-[#737579]">
      <path d="M34.258 42.216v-5.608l21.525 12.428v5.608L34.258 42.216ZM29.308 36.608 7.783 49.036v5.608l21.525-12.428v-5.608ZM55.783 12.356v5.608L34.258 30.392v-5.608l21.525-12.428ZM29.308 24.784v5.608L7.783 17.964v-5.608l21.525 12.428Z" />
    </svg>
  );
}