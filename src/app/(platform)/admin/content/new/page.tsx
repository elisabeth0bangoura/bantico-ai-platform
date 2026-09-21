"use client";

import React, { useEffect, useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  CalendarDays,
  CheckCircle2,
  Loader2,
  Palette,
  Sparkles,
} from "lucide-react";
import { doc, onSnapshot, type DocumentData } from "firebase/firestore";

import { db } from "@/lib/firebaseClient";
import { useWorkspace } from "../../../WorkspaceContext";

type BrandProfile = {
  companyName?: string;
  productName?: string;
  description?: string;
  positioning?: string;
  overallVibe?: string[];
  contentPillars?: string[];
  colors?: Array<{
    value?: string;
    role?: string;
  }>;
  primaryLogoUrl?: string | null;
};

type WorkspaceDoc = DocumentData & {
  brandProfile?: BrandProfile;
};

function safeString(value: unknown) {
  return String(value ?? "").trim();
}

function cleanId(value: unknown) {
  return safeString(value);
}

function todayDateInputValue() {
  const date = new Date();
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function getPreviewEndpoint() {
  const explicit = safeString(
    process.env.NEXT_PUBLIC_CREATE_BRAND_CAMPAIGN_PREVIEW_URL,
  );

  if (explicit) return explicit;

  const projectId = safeString(
    process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  );

  if (!projectId) return "";

  return `https://europe-west1-${projectId}.cloudfunctions.net/createBrandCampaignPreview`;
}

function ContentSidebar({ basePath }: { basePath: string }) {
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

export default function NewCampaignPage() {
  const router = useRouter();
  const pathname = usePathname() || "/content/new";
  const searchParams = useSearchParams();
  const mode = safeString(searchParams.get("mode")) || "assistant";

  const basePath = pathname.startsWith("/admin/")
    ? "/admin/content"
    : "/content";

  const {
    user: currentUser,
    organisationId: activeOrganisationId,
    workspaceId: activeWorkspaceId,
  } = useWorkspace();

  const organisationId = cleanId(activeOrganisationId);
  const workspaceId = cleanId(activeWorkspaceId);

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

  const [brandProfile, setBrandProfile] = useState<BrandProfile | null>(null);
  const [loadingBrand, setLoadingBrand] = useState(true);
  const [campaignGoal, setCampaignGoal] = useState("");
  const [startDate, setStartDate] = useState(todayDateInputValue());
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!workspaceRef || !currentUser?.uid) {
      setBrandProfile(null);
      setLoadingBrand(false);
      return;
    }

    setLoadingBrand(true);

    const unsubscribe = onSnapshot(
      workspaceRef,
      (snapshot) => {
        const data = snapshot.exists()
          ? (snapshot.data() as WorkspaceDoc)
          : null;

        setBrandProfile(
          data?.brandProfile && typeof data.brandProfile === "object"
            ? data.brandProfile
            : null,
        );
        setLoadingBrand(false);
      },
      (snapshotError) => {
        console.error("Failed to load brand profile:", snapshotError);
        setBrandProfile(null);
        setLoadingBrand(false);
      },
    );

    return () => unsubscribe();
  }, [workspaceRef, currentUser?.uid]);

  const displayName =
    safeString(brandProfile?.productName) ||
    safeString(brandProfile?.companyName) ||
    "this brand";

  async function createPreview() {
    if (!brandProfile) {
      setError("Analyze the brand before creating a campaign preview.");
      return;
    }

    if (!currentUser || !organisationId || !workspaceId) {
      setError("Workspace authentication is not ready yet.");
      return;
    }

    if (!startDate) {
      setError("Choose a start date.");
      return;
    }

    const endpoint = getPreviewEndpoint();

    if (!endpoint) {
      setError(
        "Missing NEXT_PUBLIC_FIREBASE_PROJECT_ID or NEXT_PUBLIC_CREATE_BRAND_CAMPAIGN_PREVIEW_URL.",
      );
      return;
    }

    setGenerating(true);
    setError(null);

    try {
      const idToken = await currentUser.getIdToken();
      const timezone =
        Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${idToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          organisationId,
          workspaceId,
          startDate,
          campaignGoal: campaignGoal.trim() || undefined,
          timezone,
        }),
      });

      const rawText = await response.text();
      let body: Record<string, unknown> = {};

      if (rawText) {
        try {
          body = JSON.parse(rawText) as Record<string, unknown>;
        } catch {
          body = {};
        }
      }

      if (!response.ok) {
        throw new Error(
          safeString(body.message) ||
            safeString(body.error) ||
            `Campaign preview failed with HTTP ${response.status}.`,
        );
      }

      const campaignId = safeString(body.campaignId);

      if (!campaignId) {
        throw new Error("The backend did not return a campaignId.");
      }

      router.push(`${basePath}/${campaignId}`);
    } catch (requestError) {
      console.error("Campaign preview generation failed:", requestError);
      setError(
        requestError instanceof Error
          ? requestError.message
          : "Could not create the campaign preview.",
      );
    } finally {
      setGenerating(false);
    }
  }

  return (
    <div
      className="mt-12 flex h-[calc(100dvh-48px)] min-h-0 w-full overflow-hidden bg-white text-[#262626]"
      data-bantico-new-campaign-shell="true"
    >
      <ContentSidebar basePath={basePath} />

      <main className="h-full min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain bg-white">
        <div className="flex min-h-full w-full flex-col items-stretch">
          <header className="w-full pt-12">
            <div className="mx-auto w-full max-w-[1600px] px-6 xl:px-10">
              <button
                type="button"
                onClick={() => router.push(basePath)}
                className="mb-5 inline-flex h-[26px] items-center gap-1.5 rounded-md border border-[#d4d4d4] bg-white px-2.5 py-1 text-[12px] font-[450] text-[#454545] transition-colors hover:bg-[#f7f7f7]"
              >
                <ArrowLeft className="h-[13px] w-[13px]" strokeWidth={1.7} />
                Campaigns
              </button>

              <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
                <div className="min-w-0 flex-1">
                  <h1 className="text-[28px] font-[500] leading-[34px] tracking-[-0.025em] text-[#202020]">
                    Create campaign preview
                  </h1>
                  <p className="mt-1 text-[14px] leading-5 text-[#777]">
                    Generate 5 days first so you can review the LinkedIn and Reddit writing before creating the full month.
                  </p>
                </div>
              </div>
            </div>
          </header>

          <div className="mx-auto w-full max-w-[1600px] px-6 pb-12 pt-12 xl:px-10">
            <div className="space-y-8">
              <section className="overflow-hidden rounded-lg border border-[#dedede] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.025)]">
                <div className="flex flex-col space-y-1.5 border-b border-[#dedede] bg-white px-4 py-4 md:px-6">
                  <h2 className="font-mono text-[11px] font-semibold uppercase tracking-[0.02em] text-[#2f2f2f]">
                    Campaign setup
                  </h2>
                </div>

                <div className="border-b border-[#e8e8e8] px-4 py-4 md:px-6">
                  <div className="flex flex-col gap-2 md:flex-row md:justify-between md:gap-6">
                    <div className="min-w-0 grow">
                      <p className="text-[13px] font-[450] text-[#303030]">Brand source</p>
                      <p className="mt-0.5 text-[13px] leading-[18px] text-[#7b7b7b]">
                        The saved Brand profile is the source of truth for the copy, audience, tone and later LinkedIn visuals.
                      </p>
                    </div>

                    <div className="flex shrink-0 items-center md:w-1/2 md:justify-end xl:w-2/5">
                      {loadingBrand ? (
                        <div className="inline-flex items-center gap-2 text-[13px] text-[#8a8a8a]">
                          <Loader2 className="h-[14px] w-[14px] animate-spin" />
                          Loading brand…
                        </div>
                      ) : brandProfile ? (
                        <div className="flex w-full items-center justify-between rounded-md border border-[#d9d9d9] bg-white px-3 py-2">
                          <div className="min-w-0">
                            <p className="truncate text-[13px] font-medium text-[#303030]">
                              {displayName}
                            </p>
                            <p className="mt-0.5 truncate text-[12px] text-[#8a8a8a]">
                              Brand profile ready
                            </p>
                          </div>
                          <CheckCircle2 className="h-[16px] w-[16px] shrink-0 text-[#2d9c69]" strokeWidth={1.7} />
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => router.push(`${basePath}/brand`)}
                          className="inline-flex h-[28px] items-center gap-1.5 rounded-md border border-[#d4d4d4] bg-white px-2.5 text-[12px] font-[450] text-[#343434] hover:bg-[#f7f7f7]"
                        >
                          <Palette className="h-[14px] w-[14px]" />
                          Analyze brand first
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                <div className="border-b border-[#e8e8e8] px-4 py-4 md:px-6">
                  <div className="flex flex-col-reverse gap-2 md:flex-row-reverse md:justify-between md:gap-6">
                    <div className="flex shrink-0 flex-col items-start justify-center md:w-1/2 md:items-end xl:w-2/5">
                      <input
                        type="date"
                        value={startDate}
                        onChange={(event) => setStartDate(event.target.value)}
                        className="h-[34px] w-full rounded-md border border-[#d7d7d7] bg-white px-3 text-[13px] text-[#333] outline-none transition-colors hover:border-[#c8c8c8] focus:border-[#bfbfbf] focus:ring-2 focus:ring-[#e9e9e9]"
                      />
                    </div>

                    <div className="order-2 min-w-0 grow">
                      <p className="text-[13px] font-[450] text-[#303030]">Start date</p>
                      <p className="mt-0.5 text-[13px] leading-[18px] text-[#7b7b7b]">
                        The 5 preview posts will be dated consecutively from this day.
                      </p>
                    </div>
                  </div>
                </div>

                <div className="border-b border-[#e8e8e8] px-4 py-4 md:px-6">
                  <div className="flex flex-col-reverse gap-2 md:flex-row-reverse md:justify-between md:gap-6">
                    <div className="flex shrink-0 flex-col items-start justify-center md:w-1/2 md:items-end xl:w-2/5">
                      <textarea
                        value={campaignGoal}
                        onChange={(event) => setCampaignGoal(event.target.value)}
                        placeholder="e.g. Build awareness with preschool owners and directors"
                        rows={4}
                        className="min-h-[92px] w-full resize-y rounded-md border border-[#d7d7d7] bg-white px-3 py-2 text-[13px] leading-[19px] text-[#333] outline-none transition-colors placeholder:text-[#aaa] hover:border-[#c8c8c8] focus:border-[#bfbfbf] focus:ring-2 focus:ring-[#e9e9e9]"
                      />
                    </div>

                    <div className="order-2 min-w-0 grow">
                      <p className="text-[13px] font-[450] text-[#303030]">Campaign goal</p>
                      <p className="mt-0.5 text-[13px] leading-[18px] text-[#7b7b7b]">
                        Optional. Bantico will otherwise create an awareness + education preview from the saved brand profile.
                      </p>
                    </div>
                  </div>
                </div>

                <div className="flex flex-col gap-3 px-4 py-4 md:flex-row md:items-center md:justify-between md:px-6">
                  <div className="text-[13px] text-[#7b7b7b]">
                    <span>5 days · LinkedIn text + Reddit text · no images generated</span>
                    {mode ? <span className="ml-2 text-[#aaa]">· {mode}</span> : null}
                  </div>

                  <button
                    type="button"
                    onClick={() => void createPreview()}
                    disabled={generating || !brandProfile}
                    className="inline-flex h-[28px] shrink-0 items-center justify-center gap-1.5 rounded-md border border-[#32b879] bg-[#3ecf8e] px-3 text-[12px] font-[500] text-[#16372a] transition-colors hover:bg-[#38c786] disabled:cursor-not-allowed disabled:border-[#d8d8d8] disabled:bg-[#f4f4f4] disabled:text-[#999]"
                  >
                    {generating ? (
                      <Loader2 className="h-[14px] w-[14px] animate-spin" strokeWidth={1.7} />
                    ) : (
                      <Sparkles className="h-[14px] w-[14px]" strokeWidth={1.7} />
                    )}
                    {generating ? "Generating 5 days…" : "Generate 5-day preview"}
                  </button>
                </div>
              </section>

              {error ? (
                <div className="rounded-lg border border-[#ead0d0] bg-white px-4 py-3 text-[13px] leading-[19px] text-[#a24747]">
                  {error}
                </div>
              ) : null}

              <section className="grid grid-cols-1 gap-4 md:grid-cols-3">
                <div className="rounded-lg border border-[#dedede] bg-white p-5">
                  <p className="font-mono text-[10.5px] uppercase text-[#8b8b8b]">LinkedIn</p>
                  <p className="mt-2 text-[14px] font-medium text-[#303030]">5 full posts</p>
                  <p className="mt-1 text-[13px] leading-[19px] text-[#7b7b7b]">
                    Professional, conversational writing based on the saved brand and target customer.
                  </p>
                </div>

                <div className="rounded-lg border border-[#dedede] bg-white p-5">
                  <p className="font-mono text-[10.5px] uppercase text-[#8b8b8b]">Reddit</p>
                  <p className="mt-2 text-[14px] font-medium text-[#303030]">5 text-only posts</p>
                  <p className="mt-1 text-[13px] leading-[19px] text-[#7b7b7b]">
                    Separate subreddit-native discussion angles. No images and no copied LinkedIn wording.
                  </p>
                </div>

                <div className="rounded-lg border border-[#dedede] bg-white p-5">
                  <p className="font-mono text-[10.5px] uppercase text-[#8b8b8b]">After approval</p>
                  <p className="mt-2 text-[14px] font-medium text-[#303030]">Expand to 30 days</p>
                  <p className="mt-1 text-[13px] leading-[19px] text-[#7b7b7b]">
                    Once the writing is right, turn the same brand rules into the full month and generate LinkedIn visuals.
                  </p>
                </div>
              </section>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
