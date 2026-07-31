"use client";

import type { ComponentType, FormEvent } from "react";
import { useRef, useState } from "react";
import {
  ArrowRight,
  Building2,
  ChevronRight,
  MessageCircle,
  History,
  Link2,
  Paperclip,
  Plus,
  SlidersHorizontal,
  UsersRound,
} from "lucide-react";
import { CircleFlag } from "react-circle-flags";
import { Send12 } from "reicon-react";

const suggestedSearches = [
  "Find Reddit posts where founders are asking how to get customers",
  "Find people asking for a CRM or outreach tool recommendation",
  "Find freelancers who need help finding clients",
  "Find conversations showing strong buying intent",
];

type RecommendedItem = {
  label: string;
  prompt: string;
  kind: "conversation" | "person" | "company";
  domain?: string;
  countryCode?: string;
  avatarSeed?: string;
};

const RECOMMENDED_CONVERSATIONS: RecommendedItem[] = [
  {
    label: "Looking for a tool",
    prompt:
      "Find Reddit posts and comments where someone is actively looking for a client-acquisition, outreach, or CRM tool",
    kind: "conversation",
    domain: "reddit.com",
  },
  {
    label: "First-customer problem",
    prompt:
      "Find Reddit conversations where founders are asking how to get their first customers",
    kind: "conversation",
    domain: "reddit.com",
  },
  {
    label: "Frustrated with CRM",
    prompt:
      "Find Reddit discussions where someone is frustrated with their current CRM or sales workflow",
    kind: "conversation",
    domain: "reddit.com",
  },
];

const RECOMMENDED_PEOPLE: RecommendedItem[] = [
  {
    label: "Asked for recommendations",
    prompt:
      "Find Reddit users who asked for recommendations for a CRM, outreach, or lead-generation tool",
    kind: "person",
    countryCode: "US",
    avatarSeed: "Asked for recommendations",
  },
  {
    label: "Mentioned needing help",
    prompt:
      "Find Reddit users who explicitly said they need help finding clients or improving customer acquisition",
    kind: "person",
    countryCode: "DE",
    avatarSeed: "Mentioned needing help",
  },
  {
    label: "Replied positively",
    prompt:
      "Find Reddit users who replied positively or showed interest in my posts or comments",
    kind: "person",
    countryCode: "US",
    avatarSeed: "Replied positively",
  },
];

const RECOMMENDED_COMPANIES: RecommendedItem[] = [
  {
    label: "Founder discussing acquisition",
    prompt:
      "Find companies connected to founders discussing customer-acquisition problems on Reddit",
    kind: "company",
    domain: "reddit.com",
  },
  {
    label: "Team hiring for growth",
    prompt:
      "Find companies whose founders or employees mention hiring for growth, sales, or customer acquisition",
    kind: "company",
    domain: "reddit.com",
  },
  {
    label: "Repeated problem signals",
    prompt:
      "Find companies connected to multiple Reddit conversations about the same sales or acquisition problem",
    kind: "company",
    domain: "reddit.com",
  },
];

function getBrandfetchLogo(domain: string) {
  return `https://cdn.brandfetch.io/domain/${domain}/w/400/h/400/icon?c=1idHhyM4UatCQKFblcg`;
}

function CountryBadge({ code }: { code: string }) {
  return (
    <span className="inline-flex h-[16px] w-[16px] items-center justify-center overflow-hidden rounded-full border border-white bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.06)]">
      <CircleFlag
        countryCode={code.toLowerCase()}
        height="16"
        width="16"
        className="h-[16px] w-[16px] object-cover"
      />
    </span>
  );
}

function BoringAvatar({
  name,
  size = 18,
  colors = [
    "#2D3047",
    "#43BCCD",
    "#EA3546",
    "#F9C80E",
    "#845EC2",
    "#FF6B6B",
  ],
}: {
  name: string;
  size?: number;
  colors?: string[];
}) {
  const hash = [...name].reduce((total, character) => {
    return total + character.charCodeAt(0);
  }, 0);

  const background = colors[hash % colors.length];
  const firstColor = colors[(hash * 3) % colors.length];
  const secondColor = colors[(hash * 7) % colors.length];
  const firstRotation = (hash * 13) % 360;
  const secondRotation = (hash * 17) % 360;
  const id = `recommended-avatar-${hash}-${size}`;

  return (
    <svg
      viewBox="0 0 80 80"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      role="img"
      aria-hidden="true"
    >
      <defs>
        <filter
          id={`filter-${id}`}
          filterUnits="userSpaceOnUse"
          colorInterpolationFilters="sRGB"
        >
          <feFlood floodOpacity={0} result="background" />
          <feBlend in="SourceGraphic" in2="background" result="shape" />
          <feGaussianBlur stdDeviation={7} result="blur" />
        </filter>
      </defs>

      <mask
        id={id}
        maskUnits="userSpaceOnUse"
        x={0}
        y={0}
        width={80}
        height={80}
      >
        <rect width={80} height={80} rx={160} fill="#fff" />
      </mask>

      <g mask={`url(#${id})`}>
        <rect width={80} height={80} fill={background} />
        <path
          filter={`url(#filter-${id})`}
          d="M32.414 59.35L50.376 70.5H72.5v-71H33.728L26.5 13.381l19.057 27.08L32.414 59.35z"
          fill={firstColor}
          transform={`translate(-4 -4) rotate(${firstRotation} 40 40) scale(1.4)`}
        />
        <path
          filter={`url(#filter-${id})`}
          d="M22.216 24L0 46.75l14.108 38.129L78 86l-3.081-59.276-22.378 4.005 12.972 20.186-23.35 27.395L22.215 24z"
          fill={secondColor}
          transform={`translate(0 0) rotate(${secondRotation} 40 40) scale(1.3)`}
          style={{ mixBlendMode: "overlay" }}
        />
      </g>
    </svg>
  );
}

function BrandLogo({
  domain,
  label,
  size = 18,
}: {
  domain?: string;
  label: string;
  size?: number;
}) {
  const [failed, setFailed] = useState(false);

  if (!domain || failed) {
    return (
      <div
        className="flex items-center justify-center rounded-full bg-[#f5f5f5] text-[10px] font-medium text-[#777777]"
        style={{ width: size, height: size }}
      >
        {label.slice(0, 1).toUpperCase()}
      </div>
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={getBrandfetchLogo(domain)}
      alt={label}
      width={size}
      height={size}
      onError={() => setFailed(true)}
      className="rounded-full object-contain"
      style={{ width: size, height: size }}
    />
  );
}

function PersonMark({ item }: { item: RecommendedItem }) {
  return (
    <div className="flex items-center">
      <div style={{ width: 18, height: 18 }}>
        <BoringAvatar name={item.avatarSeed || item.label} size={18} />
      </div>

      {item.countryCode ? (
        <div
          className="flex items-center justify-center overflow-hidden rounded-full bg-white"
          style={{
            width: 16,
            height: 16,
            marginLeft: -4,
          }}
        >
          <CountryBadge code={item.countryCode} />
        </div>
      ) : null}
    </div>
  );
}

function LogoMark({ item }: { item: RecommendedItem }) {
  if (item.kind === "person") {
    return <PersonMark item={item} />;
  }

  return <BrandLogo domain={item.domain} label={item.label} size={18} />;
}

function RecommendedMiniCard({
  title,
  icon: Icon,
  items,
  onPick,
}: {
  title: string;
  icon: ComponentType<{ size?: number; className?: string }>;
  items: RecommendedItem[];
  onPick: (value: string) => void;
}) {
  return (
    <div className="rounded-[22px] border border-[#eeeeee] bg-[#FFFFFF] p-4">
      <div className="mb-3 flex items-center gap-2">
        <div className="flex h-7 w-7 items-center justify-center rounded-full bg-[#f5f5f5] text-[#999999]">
          <Icon size={15} />
        </div>

        <span className="text-[14px] font-medium text-[#181925]">{title}</span>
      </div>

      <div className="flex flex-col gap-2">
        {items.map((item) => (
          <button
            key={`${title}-${item.label}`}
            type="button"
            onClick={() => onPick(item.prompt)}
            className="group flex min-h-[46px] items-center justify-between rounded-[14px] bg-white px-3 text-left transition-colors hover:bg-[#fafafa]"
          >
            <div className="flex min-w-0 items-center gap-2">
              <LogoMark item={item} />

              <span className="truncate text-[14px] text-[#181925]">
                {item.label}
              </span>
            </div>

            <span className="ml-3 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#f5f5f5] text-[#999999] transition-colors group-hover:text-[#181925]">
              <ArrowRight size={13} />
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

export default function DiscoverPage() {
  const [query, setQuery] = useState("");
  const [messages, setMessages] = useState<string[]>([]);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const canSubmit = query.trim().length > 0;
  const isChatEmpty = messages.length === 0;

  function createNewSearch() {
    setQuery("");
    setMessages([]);

    window.requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
  }

  function selectSuggestedSearch(suggestion: string) {
    setQuery(suggestion);

    window.requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
  }

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const cleanedQuery = query.trim();

    if (!cleanedQuery) return;

    setMessages((current) => [...current, cleanedQuery]);
    setQuery("");

    // Replace this with Bantico's opportunity discovery action.
    console.log("Bantico opportunity search:", cleanedQuery);
  }

  const composer = (
    <form
      onSubmit={submitSearch}
      className="rounded-[12px] border-[0.5px] border-[#dedede] bg-[#FFFFFF] p-[8px] shadow-[0_2px_10px_rgba(0,0,0,0.055)]"
    >
      <textarea
        ref={inputRef}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            event.currentTarget.form?.requestSubmit();
          }
        }}
        rows={3}
        placeholder="Describe who or what you want Bantico to find..."
        className="block min-h-[92px] max-h-[180px] w-full resize-none overflow-y-auto bg-transparent px-[6px] py-[6px] pr-[10px] text-[17px] leading-[25px] text-[#303030] outline-none placeholder:whitespace-normal placeholder:text-[#999999]"
      />

      <div className="flex h-[28px] items-center justify-between">
        <div className="flex items-center gap-[2px]">
          <button
            type="button"
            aria-label="Search history"
            className="flex h-[28px] w-[28px] items-center justify-center rounded-[6px] text-[#474747] hover:bg-black/[0.045]"
          >
            <History className="h-[16px] w-[16px]" strokeWidth={1.7} />
          </button>

          <button
            type="button"
            aria-label="Search settings"
            className="flex h-[28px] w-[28px] items-center justify-center rounded-[6px] text-[#474747] hover:bg-black/[0.045]"
          >
            <SlidersHorizontal
              className="h-[16px] w-[16px]"
              strokeWidth={1.7}
            />
          </button>
        </div>

        <div className="flex items-center gap-[4px]">
          <button
            type="button"
            aria-label="Attach file"
            className="flex h-[28px] w-[28px] items-center justify-center rounded-[6px] text-[#474747] hover:bg-black/[0.045]"
          >
            <Paperclip className="h-[16px] w-[16px]" strokeWidth={1.7} />
          </button>

          <button
            ref={(node) => {
              node?.style.setProperty("border-radius", "10px", "important");
            }}
            type="submit"
            aria-label="Search for opportunities"
            disabled={!canSubmit}
            className="flex h-[28px] w-[28px] items-center justify-center !rounded-[10px] bg-[#e1ddf6] text-white transition-colors enabled:bg-[#8677FF] enabled:text-white enabled:hover:bg-[#7868f2] disabled:cursor-default"
            style={{ borderRadius: "10px" }}
          >
            <Send12 className="h-[15px] w-[15px]" strokeWidth={1.8} />
          </button>
        </div>
      </div>
    </form>
  );

  return (
    <div className="relative h-full min-h-[680px] w-full overflow-hidden bg-[#FAFAFA] font-sans text-[#252525] antialiased">
      <header className="flex h-[44px] w-full shrink-0 items-center justify-end px-[14px]">
        <div className="flex shrink-0 items-center gap-[6px]">
          <button
            type="button"
            aria-label="Copy page link"
            className="flex h-[26px] w-[26px] items-center justify-center rounded-[6px] hover:bg-black/[0.045]"
          >
            <Link2 className="h-[16px] w-[16px]" strokeWidth={1.75} />
          </button>

          <button
            type="button"
            onClick={createNewSearch}
            className="flex h-[30px] items-center gap-[5px] rounded-[7px] border-[0.5px] border-[#d7d7d7] bg-white px-[9px] text-[13px] font-medium text-[#303030] shadow-[0_1px_2px_rgba(0,0,0,0.06)] hover:bg-[#f6f6f6]"
          >
            <Plus className="h-[15px] w-[15px]" strokeWidth={1.8} />

            <span className="hidden sm:inline">New search</span>
          </button>
        </div>
      </header>

      <div className="absolute inset-x-0 bottom-0 top-[44px] overflow-y-auto">
        {isChatEmpty ? (
          <div className="flex min-h-full w-full flex-col items-center px-5 pb-[52px] pt-[96px] sm:px-8">
            <div className="w-full max-w-[660px]">{composer}</div>

            <div className="mt-[30px] w-full max-w-[660px]">
              <div className="mb-[11px] px-[2px] text-[14px] font-medium text-[#666666]">
                Try a search
              </div>

              <div className="grid grid-cols-1 gap-[8px] sm:grid-cols-2">
                {suggestedSearches.map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    onClick={() => selectSuggestedSearch(suggestion)}
                    className="group flex min-h-[50px] w-full items-center justify-between gap-[12px] rounded-[9px] border-[0.5px] border-[#dedede] bg-[#FFFFFF] px-[14px] py-[11px] text-left transition-colors hover:bg-black/[0.025]"
                  >
                    <span className="text-[14px] leading-[20px] text-[#4f4f4f]">
                      {suggestion}
                    </span>

                    <ChevronRight
                      className="h-[14px] w-[14px] shrink-0 text-[#a0a0a0] transition-transform group-hover:translate-x-[1px]"
                      strokeWidth={1.7}
                    />
                  </button>
                ))}
              </div>
            </div>

            <section className="mt-[72px] w-full max-w-[1010px] pb-[46px]">
              <div className="flex w-full flex-col items-center justify-center gap-1">
                <h2 className="text-[28px] font-medium tracking-[-0.025em] text-[#181925]">
                  Recommended for you
                </h2>

                <p className="text-center text-[15px] text-[#666666]">
                 Based on your settings
                </p>
              </div>

              <div className="mt-8 grid gap-4 md:grid-cols-3">
                <RecommendedMiniCard
                  title="Conversations to join"
                  icon={MessageCircle}
                  items={RECOMMENDED_CONVERSATIONS}
                  onPick={selectSuggestedSearch}
                />

                <RecommendedMiniCard
                  title="People showing intent"
                  icon={UsersRound}
                  items={RECOMMENDED_PEOPLE}
                  onPick={selectSuggestedSearch}
                />

                <RecommendedMiniCard
                  title="Companies worth researching"
                  icon={Building2}
                  items={RECOMMENDED_COMPANIES}
                  onPick={selectSuggestedSearch}
                />
              </div>
            </section>
          </div>
        ) : (
          <div className="relative flex min-h-full w-full flex-col items-center px-5 sm:px-8">
            <div className="w-full max-w-[660px] flex-1 py-[34px]">
              <div className="flex flex-col gap-[12px]">
                {messages.map((message, index) => (
                  <div
                    key={`${message}-${index}`}
                    className="ml-auto max-w-[82%] rounded-[12px] bg-[#eeeeee] px-[12px] py-[9px] text-[14px] leading-[20px] text-[#303030]"
                  >
                    {message}
                  </div>
                ))}
              </div>
            </div>

            <div className="w-full max-w-[660px] pb-[10px]">{composer}</div>
          </div>
        )}
      </div>
    </div>
  );
}