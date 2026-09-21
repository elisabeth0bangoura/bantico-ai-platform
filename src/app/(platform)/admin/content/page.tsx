"use client";

import React, { useEffect, useMemo, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  CalendarDays,
  ChevronRight,
  FileText,
  Globe2,
  ImageIcon,
  LayoutTemplate,
  Palette,
  Plus,
  Sparkles,
  WandSparkles,
} from "lucide-react";
import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  type DocumentData,
} from "firebase/firestore";

import { db } from "@/lib/firebaseClient";
import { useWorkspace } from "../../WorkspaceContext";

type CampaignDoc = {
  id: string;
  campaignName?: string;
  campaignSummary?: string;
  campaignGoal?: string;
  websiteUrl?: string;
  startDate?: string;
  days?: number;
  platforms?: string[];
  timezone?: string;
  status?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
};

function cleanId(value: unknown) {
  return String(value ?? "").trim();
}

function safeString(value: unknown) {
  return String(value ?? "").trim();
}

function getTimestampMilliseconds(value: unknown) {
  if (!value) return 0;

  if (
    typeof value === "object" &&
    value !== null &&
    "toMillis" in value &&
    typeof (value as { toMillis?: unknown }).toMillis === "function"
  ) {
    return (value as { toMillis: () => number }).toMillis();
  }

  if (value instanceof Date) return value.getTime();

  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatCampaignMonth(campaign: CampaignDoc) {
  const source =
    safeString(campaign.startDate) ||
    (campaign.createdAt && getTimestampMilliseconds(campaign.createdAt)
      ? new Date(getTimestampMilliseconds(campaign.createdAt)).toISOString()
      : "");

  if (!source) return "Monthly campaign";

  const date = new Date(source);
  if (Number.isNaN(date.getTime())) return "Monthly campaign";

  return new Intl.DateTimeFormat("en", {
    month: "long",
    year: "numeric",
  }).format(date);
}

function formatPlatforms(platforms?: string[]) {
  if (!Array.isArray(platforms) || platforms.length === 0) {
    return "Content campaign";
  }

  return platforms
    .map((platform) => {
      const value = safeString(platform).toLowerCase();
      if (value === "linkedin") return "LinkedIn";
      if (value === "reddit") return "Reddit";
      if (value === "instagram") return "Instagram";
      if (value === "facebook") return "Facebook";
      if (value === "x" || value === "twitter") return "X";
      return value ? value.charAt(0).toUpperCase() + value.slice(1) : "";
    })
    .filter(Boolean)
    .join(", ");
}

function getCampaignStatusLabel(status?: string) {
  const normalized = safeString(status).toLowerCase();

  if (normalized === "active" || normalized === "running") return "Running";
  if (normalized === "scheduled") return "Scheduled";
  if (normalized === "completed" || normalized === "finished") return "Completed";
  if (normalized === "paused") return "Paused";
  return "Draft";
}

function getCampaignStatusClasses(status?: string) {
  const normalized = safeString(status).toLowerCase();

  if (normalized === "active" || normalized === "running") {
    return "border-[#b8e8cf] bg-[#eefbf4] text-[#257953]";
  }

  if (normalized === "scheduled") {
    return "border-[#cddcf7] bg-[#f3f7ff] text-[#476c9b]";
  }

  if (normalized === "completed" || normalized === "finished") {
    return "border-[#d9d9d9] bg-white text-[#666]";
  }

  if (normalized === "paused") {
    return "border-[#eed9b5] bg-[#fff8eb] text-[#946f2a]";
  }

  return "border-[#dedede] bg-white text-[#777]";
}

function ContentSidebar({
  basePath,
}: {
  basePath: string;
}) {
  const pathname = usePathname() || basePath;
  const router = useRouter();

  const items = [
    {
      label: "Campaigns",
      href: basePath,
      icon: CalendarDays,
    },
    {
      label: "Brand",
      href: `${basePath}/brand`,
      icon: Palette,
    },
  ];

  return (
    <aside className="hidden h-full min-h-0 w-[256px] shrink-0 flex-col border-r border-[#e5e5e5] bg-white lg:flex">
      <div className="flex h-12 shrink-0 items-center border-b border-[#e5e5e5] px-6">
        <h2 className="min-w-0 truncate text-[14px] font-medium text-[#262626]">
          Content
        </h2>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto py-4">
        <div className="mx-3 mb-2 px-3 font-mono text-[11px] font-normal uppercase tracking-[0.02em] text-[#8b8b8b]">
          Manage
        </div>

        <nav className="mx-3 space-y-px" aria-label="Content navigation">
          {items.map((item) => {
            const Icon = item.icon;
            const active =
              item.href === basePath
                ? pathname === basePath || /^\/admin\/content\/?$/.test(pathname)
                : pathname === item.href || pathname.startsWith(`${item.href}/`);

            return (
              <button
                key={item.href}
                type="button"
                onClick={() => router.push(item.href)}
                className={[
                  "flex min-h-[28px] w-full items-center gap-2 rounded-md px-3 py-[3px] text-left text-[13px] transition-colors",
                  active
                    ? "bg-[#f2f2f2] font-medium text-[#262626]"
                    : "font-[450] text-[#676767] hover:bg-[#f7f7f7] hover:text-[#262626]",
                ].join(" ")}
              >
                <Icon className="h-[15px] w-[15px] shrink-0" strokeWidth={1.65} />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>
    </aside>
  );
}

function ActionCard({
  icon: Icon,
  title,
  description,
  buttonLabel,
  onClick,
  accent = false,
}: {
  icon: React.ComponentType<{
    className?: string;
    strokeWidth?: number;
  }>;
  title: string;
  description: string;
  buttonLabel: string;
  onClick: () => void;
  accent?: boolean;
}) {
  return (
    <div className="flex flex-col p-8">
      <div className="flex items-center gap-2">
        <span
          className={[
            "flex h-5 w-5 items-center justify-center",
            accent ? "text-[#2f9e6c]" : "text-[#343434]",
          ].join(" ")}
        >
          <Icon className="h-5 w-5" strokeWidth={1.45} />
        </span>
        <h3 className="text-[15px] font-[450] text-[#262626]">{title}</h3>
      </div>

      <p className="mb-4 mt-1 text-[13px] leading-[19px] text-[#777]">
        {description}
      </p>

      <div>
        <button
          type="button"
          onClick={onClick}
          className="inline-flex h-[26px] items-center justify-center rounded-md border border-[#d3d3d3] bg-white px-2.5 py-1 text-[12px] font-[450] text-[#383838] transition-colors hover:bg-[#f7f7f7]"
        >
          {buttonLabel}
        </button>
      </div>
    </div>
  );
}

export default function ContentPage() {
  const router = useRouter();
  const pathname = usePathname() || "/content";

  const {
    user: currentUser,
    organisationId: activeOrganisationId,
    workspaceId: activeWorkspaceId,
  } = useWorkspace();

  const organisationId = cleanId(activeOrganisationId);
  const workspaceId = cleanId(activeWorkspaceId);
  const isAdminRoute = pathname.startsWith("/admin/");
  const basePath = isAdminRoute ? "/admin/content" : "/content";

  const [campaigns, setCampaigns] = useState<CampaignDoc[]>([]);
  const [loadingCampaigns, setLoadingCampaigns] = useState(true);
  const [campaignError, setCampaignError] = useState<string | null>(null);

  const workspaceRef = useMemo(() => {
    if (!organisationId || !workspaceId) return null;

    return doc(
      db,
      "Organisation",
      organisationId,
      "WorkSpace",
      workspaceId,
    );
  }, [organisationId, workspaceId]);

  useEffect(() => {
    if (!workspaceRef || !currentUser?.uid) {
      setCampaigns([]);
      setLoadingCampaigns(false);
      return;
    }

    setLoadingCampaigns(true);
    setCampaignError(null);

    const campaignsRef = collection(workspaceRef, "Campaigns");

    const unsubscribe = onSnapshot(
      query(campaignsRef, orderBy("createdAt", "desc"), limit(36)),
      (snapshot) => {
        const nextCampaigns = snapshot.docs.map((campaignDocument) => ({
          id: campaignDocument.id,
          ...(campaignDocument.data() as DocumentData),
        })) as CampaignDoc[];

        setCampaigns(nextCampaigns);
        setLoadingCampaigns(false);
      },
      (error) => {
        console.error("Failed to load content campaigns:", error);
        setCampaignError("Could not load campaigns.");
        setLoadingCampaigns(false);
      },
    );

    return () => unsubscribe();
  }, [workspaceRef, currentUser?.uid]);

  function goToNewCampaign(mode?: "website" | "assistant" | "blank") {
    const params = mode ? `?mode=${encodeURIComponent(mode)}` : "";
    router.push(`${basePath}/new${params}`);
  }

  return (
    <div
      className="mt-12 flex h-[calc(100dvh-48px)] min-h-0 w-full overflow-hidden bg-white text-[#262626]"
      data-bantico-content-shell="true"
    >
      <ContentSidebar basePath={basePath} />

      <main className="h-full min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain bg-white">
        <div className="flex min-h-full w-full flex-col items-stretch">
          <header className="w-full pt-12">
            <div className="mx-auto w-full max-w-[1600px] px-6 xl:px-10">
              <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
                <div className="min-w-0 flex-1">
                  <h1 className="text-[28px] font-[500] leading-[34px] tracking-[-0.025em] text-[#202020]">
                Content
              </h1>
                  <p className="mt-1 text-[14px] leading-5 text-[#777]">
                Create branded monthly campaigns and schedule content for every channel.
              </p>
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => router.push(`${basePath}/brand`)}
                className="inline-flex h-[26px] items-center gap-1.5 rounded-md border border-[#d4d4d4] bg-white px-2.5 py-1 text-[12px] font-[450] text-[#343434] transition-colors hover:bg-[#f7f7f7]"
              >
                <Palette className="h-[14px] w-[14px] text-[#777]" strokeWidth={1.55} />
                Brand
              </button>

              <button
                type="button"
                onClick={() => router.push(`${basePath}/templates`)}
                className="inline-flex h-[26px] items-center gap-1.5 rounded-md border border-[#d4d4d4] bg-white px-2.5 py-1 text-[12px] font-[450] text-[#343434] transition-colors hover:bg-[#f7f7f7]"
              >
                <LayoutTemplate className="h-[14px] w-[14px] text-[#777]" strokeWidth={1.55} />
                Templates
              </button>

              <button
                type="button"
                onClick={() => goToNewCampaign("website")}
                className="inline-flex h-[26px] items-center gap-1.5 rounded-md border border-[#32b879] bg-[#3ecf8e] px-2.5 py-1 text-[12px] font-[450] text-[#16372a] transition-colors hover:bg-[#38c786]"
              >
                <Plus className="h-[14px] w-[14px]" strokeWidth={1.7} />
                New campaign
              </button>
                </div>
              </div>
            </div>
          </header>

          <section className="mx-auto w-full max-w-[1600px] px-6 pt-12 xl:px-10">
            <div className="overflow-hidden rounded-lg border border-[#dedede] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.025)]">
              <div className="flex items-center border-b border-[#dedede] bg-white px-4 py-4 md:px-6">
                <h2 className="font-mono text-[11px] font-semibold uppercase tracking-[0.02em] text-[#2f2f2f]">
                  Create your next campaign
                </h2>
              </div>

              <div className="grid grid-cols-1 divide-y divide-[#dedede] bg-white md:grid-cols-3 md:divide-x md:divide-y-0">
                <ActionCard
                  icon={Globe2}
                  title="From website"
                  description="Analyze your website, brand colors, logo, imagery and voice, then build a full month of content."
                  buttonLabel="Analyze website"
                  onClick={() => goToNewCampaign("website")}
                />

                <ActionCard
                  icon={WandSparkles}
                  title="AI Assistant"
                  description="Use your saved brand profile and a goal to generate a complete campaign with copy and visual concepts."
                  buttonLabel="Create with AI"
                  onClick={() => goToNewCampaign("assistant")}
                  accent
                />

                <ActionCard
                  icon={FileText}
                  title="Blank campaign"
                  description="Start from scratch and manually add posts, visuals, channels and publishing dates."
                  buttonLabel="Create manually"
                  onClick={() => goToNewCampaign("blank")}
                />
              </div>
            </div>
          </section>

          <section className="mx-auto w-full max-w-[1600px] px-6 pb-12 pt-12 xl:px-10">
            <div className="mb-4 flex items-end justify-between gap-4">
              <div>
                <h2 className="text-[18px] font-[500] leading-7 text-[#262626]">
                  Campaigns
                </h2>
                <p className="mt-0.5 text-[13px] text-[#8a8a8a]">
                  Your monthly content campaigns.
                </p>
              </div>

              {campaigns.length > 0 ? (
                <span className="text-[12px] text-[#929292]">
                  {campaigns.length} {campaigns.length === 1 ? "campaign" : "campaigns"}
                </span>
              ) : null}
            </div>

            <div className="overflow-hidden rounded-lg border border-[#dedede] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
              {loadingCampaigns ? (
                <div className="space-y-0">
                  {[0, 1, 2].map((item) => (
                    <div
                      key={item}
                      className="flex min-h-[68px] items-center gap-4 border-b border-[#ededed] px-4 last:border-b-0 md:px-5"
                    >
                      <div className="h-4 w-4 animate-pulse rounded bg-[#eeeeee]" />
                      <div className="min-w-0 flex-1 space-y-2">
                        <div className="h-3 w-[180px] animate-pulse rounded bg-[#ededed]" />
                        <div className="h-3 w-[280px] max-w-full animate-pulse rounded bg-[#f2f2f2]" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : campaignError ? (
                <div className="flex min-h-[110px] items-center px-5 text-[13px] text-[#8b4d4d]">
                  {campaignError}
                </div>
              ) : campaigns.length === 0 ? (
                <div className="flex min-h-[150px] flex-col items-center justify-center px-6 py-8 text-center">
                  <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#e0e0e0] bg-white text-[#727272]">
                    <Sparkles className="h-[17px] w-[17px]" strokeWidth={1.5} />
                  </div>
                  <p className="mt-3 text-[14px] font-medium text-[#363636]">
                    No campaigns yet
                  </p>
                  <p className="mt-1 max-w-[420px] text-[13px] leading-[19px] text-[#8a8a8a]">
                    Analyze a website and Bantico will build the first month of branded content for you.
                  </p>
                  <button
                    type="button"
                    onClick={() => goToNewCampaign("website")}
                    className="mt-4 inline-flex h-[28px] items-center gap-1.5 rounded-md border border-[#d2d2d2] bg-white px-2.5 text-[12px] font-medium text-[#343434] hover:bg-[#f7f7f7]"
                  >
                    <Plus className="h-[14px] w-[14px]" />
                    Create campaign
                  </button>
                </div>
              ) : (
                campaigns.map((campaign) => {
                  const month = formatCampaignMonth(campaign);
                  const campaignName =
                    safeString(campaign.campaignName) || `${month} campaign`;
                  const platforms = formatPlatforms(campaign.platforms);
                  const days = Number(campaign.days) || 30;
                  const summary = safeString(campaign.campaignSummary);
                  const statusLabel = getCampaignStatusLabel(campaign.status);

                  return (
                    <button
                      key={campaign.id}
                      type="button"
                      onClick={() => router.push(`${basePath}/${campaign.id}`)}
                      className="group flex min-h-[60px] w-full items-center gap-4 border-b border-[#ededed] px-4 py-3 text-left transition-colors last:border-b-0 hover:bg-[#fafafa] md:px-5"
                    >
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[#e3e3e3] bg-white text-[#666]">
                        <ImageIcon className="h-[16px] w-[16px]" strokeWidth={1.45} />
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                          <p className="truncate text-[13.5px] font-medium text-[#2c2c2c]">
                            {campaignName}
                          </p>
                          <span
                            className={[
                              "inline-flex h-[20px] items-center rounded-full border px-2 text-[10.5px] font-medium",
                              getCampaignStatusClasses(campaign.status),
                            ].join(" ")}
                          >
                            {statusLabel}
                          </span>
                        </div>

                        <p className="mt-[2px] truncate text-[12.5px] leading-[18px] text-[#8a8a8a]">
                          {summary || `${month} · ${days} days · ${platforms}`}
                        </p>
                      </div>

                      <div className="hidden shrink-0 items-center gap-5 text-[12px] text-[#8b8b8b] md:flex">
                        <span>{month}</span>
                        <span>{days} days</span>
                        <span className="max-w-[180px] truncate">{platforms}</span>
                      </div>

                      <ChevronRight
                        className="h-[16px] w-[16px] shrink-0 text-[#aaa] transition-transform group-hover:translate-x-[2px] group-hover:text-[#666]"
                        strokeWidth={1.5}
                      />
                    </button>
                  );
                })
              )}
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
