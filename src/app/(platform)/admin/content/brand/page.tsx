"use client";

import React, { useEffect, useMemo, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  CalendarDays,
  CheckCircle2,
  Globe2,
  ImageIcon,
  Loader2,
  MessageSquareText,
  Palette,
  Plus,
  RefreshCw,
  Shapes,
  Sparkles,
  Type,
} from "lucide-react";
import { doc, onSnapshot, type DocumentData } from "firebase/firestore";

import { db } from "@/lib/firebaseClient";
import { useWorkspace } from "../../../WorkspaceContext";

type BrandColor = {
  value?: string;
  role?: string;
  confidence?: number;
};

type BrandProfile = {
  companyName?: string;
  productName?: string;
  industry?: string;
  offeringType?: string;
  description?: string;
  positioning?: string;
  targetCustomers?: string[];
  problemsSolved?: string[];
  keyBenefits?: string[];
  productFeatures?: string[];
  proofPoints?: string[];
  toneOfVoice?: string[];
  messagingPatterns?: string[];
  preferredWords?: string[];
  wordsToAvoid?: string[];
  colors?: BrandColor[];
  fontFamilies?: string[];
  primaryLogoUrl?: string | null;
  alternateLogoUrls?: string[];
  illustrationAssetUrls?: string[];
  productScreenshotUrls?: string[];
  heroImageUrls?: string[];
  overallVibe?: string[];
  illustrationStyle?: string;
  photographyStyle?: string;
  productUiStyle?: string;
  iconStyle?: string;
  shapeLanguage?: string;
  compositionPatterns?: string[];
  recurringMotifs?: string[];
  visualDos?: string[];
  visualDonts?: string[];
  contentPillars?: string[];
  unsupportedClaimsToAvoid?: string[];
  sourcePages?: string[];
  confidence?: number;
  websiteUrl?: string;
  researchedAt?: unknown;
  updatedAt?: unknown;
};

type WorkspaceBrandDoc = DocumentData & {
  brandProfile?: BrandProfile;
  businessProfile?: {
    websiteUrl?: string;
  };
  websiteUrl?: string;
  business_domain_link?: string;
};

function safeString(value: unknown) {
  return String(value ?? "").trim();
}

function cleanId(value: unknown) {
  return safeString(value);
}

function normalizeHex(value: unknown) {
  const raw = safeString(value).toUpperCase();
  if (/^#[0-9A-F]{6}$/.test(raw)) return raw;
  if (/^#[0-9A-F]{3}$/.test(raw)) {
    return `#${raw[1]}${raw[1]}${raw[2]}${raw[2]}${raw[3]}${raw[3]}`;
  }
  return raw;
}

function prettifyRole(value: unknown) {
  const raw = safeString(value).toLowerCase();
  if (!raw) return "Brand color";
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

function formatTimestamp(value: unknown) {
  if (!value) return "";

  let date: Date | null = null;

  if (
    typeof value === "object" &&
    value !== null &&
    "toDate" in value &&
    typeof (value as { toDate?: unknown }).toDate === "function"
  ) {
    date = (value as { toDate: () => Date }).toDate();
  } else if (value instanceof Date) {
    date = value;
  } else {
    const parsed = new Date(String(value));
    if (!Number.isNaN(parsed.getTime())) date = parsed;
  }

  if (!date) return "";

  return new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function getBrandEndpoint() {
  const explicit = safeString(
    process.env.NEXT_PUBLIC_ANALYZE_WEBSITE_BRAND_URL,
  );

  if (explicit) return explicit;

  const projectId = safeString(
    process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  );

  if (!projectId) return "";

  return `https://europe-west1-${projectId}.cloudfunctions.net/analyzeWebsiteBrand`;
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

function SectionHeader({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col justify-between gap-2 md:flex-row md:items-center">
      <div className="space-y-1">
        <h2 className="text-[15px] font-[450] text-[#262626]">{title}</h2>
        <p className="text-[13px] leading-[18px] text-[#747474]">{description}</p>
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}

function EmptyBrandState() {
  return (
    <div className="flex min-h-[110px] items-center px-4 py-5 md:px-6">
      <div>
        <p className="text-[13px] font-medium text-[#343434]">No brand profile yet</p>
        <p className="mt-1 text-[13px] text-[#777]">
          Analyze the website above to extract colors, logo, visual style and brand voice.
        </p>
      </div>
    </div>
  );
}

function PillList({ values }: { values?: string[] }) {
  const items = Array.isArray(values) ? values.filter((value) => safeString(value)) : [];

  if (!items.length) {
    return <span className="text-[13px] text-[#999]">Not detected</span>;
  }

  return (
    <div className="flex flex-wrap gap-1.5">
      {items.map((item) => (
        <span
          key={item}
          className="inline-flex min-h-[24px] items-center rounded-md border border-[#dedede] bg-white px-2 text-[12px] text-[#4e4e4e]"
        >
          {item}
        </span>
      ))}
    </div>
  );
}

function DetailRow({
  label,
  description,
  value,
}: {
  label: string;
  description?: string;
  value: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 border-b border-[#e8e8e8] px-4 py-4 last:border-b-0 md:flex-row md:justify-between md:gap-6 md:px-6">
      <div className="min-w-0 flex-1">
        <p className="text-[13px] font-[450] text-[#303030]">{label}</p>
        {description ? (
          <p className="mt-0.5 text-[13px] leading-[18px] text-[#7b7b7b]">
            {description}
          </p>
        ) : null}
      </div>
      <div className="min-w-0 md:w-1/2 xl:w-2/5">{value}</div>
    </div>
  );
}

export default function BrandPage() {
  const router = useRouter();
  const pathname = usePathname() || "/content/brand";

  const {
    user: currentUser,
    organisationId: activeOrganisationId,
    workspaceId: activeWorkspaceId,
  } = useWorkspace();

  const organisationId = cleanId(activeOrganisationId);
  const workspaceId = cleanId(activeWorkspaceId);
  const isAdminRoute = pathname.startsWith("/admin/");
  const basePath = isAdminRoute ? "/admin/content" : "/content";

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
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [loadingBrand, setLoadingBrand] = useState(true);
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [analysisSuccess, setAnalysisSuccess] = useState<string | null>(null);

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
        const data = (snapshot.data() || {}) as WorkspaceBrandDoc;
        const nextProfile =
          data.brandProfile && typeof data.brandProfile === "object"
            ? data.brandProfile
            : null;

        setBrandProfile(nextProfile);

        setWebsiteUrl((current) => {
          if (current) return current;

          return (
            safeString(nextProfile?.websiteUrl) ||
            safeString(data.businessProfile?.websiteUrl) ||
            safeString(data.websiteUrl) ||
            safeString(data.business_domain_link)
          );
        });

        setLoadingBrand(false);
      },
      (error) => {
        console.error("Failed to load brand profile:", error);
        setAnalysisError("Could not load the brand profile.");
        setLoadingBrand(false);
      },
    );

    return () => unsubscribe();
  }, [workspaceRef, currentUser?.uid]);

  async function analyzeWebsite() {
    const url = websiteUrl.trim();

    if (!url) {
      setAnalysisError("Enter the customer's website first.");
      return;
    }

    if (!currentUser || !organisationId || !workspaceId) {
      setAnalysisError("Workspace authentication is not ready yet.");
      return;
    }

    const endpoint = getBrandEndpoint();

    if (!endpoint) {
      setAnalysisError(
        "Missing NEXT_PUBLIC_FIREBASE_PROJECT_ID or NEXT_PUBLIC_ANALYZE_WEBSITE_BRAND_URL.",
      );
      return;
    }

    setAnalyzing(true);
    setAnalysisError(null);
    setAnalysisSuccess(null);

    try {
      const idToken = await currentUser.getIdToken();

      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${idToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          organisationId,
          workspaceId,
          websiteUrl: url,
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
            `Brand analysis failed with HTTP ${response.status}.`,
        );
      }

      if (body.brandProfile && typeof body.brandProfile === "object") {
        setBrandProfile(body.brandProfile as BrandProfile);
      }

      setAnalysisSuccess("Brand profile analyzed and saved.");
    } catch (error) {
      console.error("Brand analysis failed:", error);
      setAnalysisError(
        error instanceof Error ? error.message : "Could not analyze this website.",
      );
    } finally {
      setAnalyzing(false);
    }
  }

  const colors = Array.isArray(brandProfile?.colors)
    ? brandProfile!.colors!.filter((color) => safeString(color.value))
    : [];

  const analyzedAt = formatTimestamp(
    brandProfile?.updatedAt || brandProfile?.researchedAt,
  );

  return (
    <div
      className="mt-12 flex h-[calc(100dvh-48px)] min-h-0 w-full overflow-hidden bg-white text-[#262626]"
      data-bantico-brand-shell="true"
    >
      <ContentSidebar basePath={basePath} />

      <main className="h-full min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain bg-white">
        <div className="flex min-h-full w-full flex-col items-stretch">
          <header className="w-full pt-12">
            <div className="mx-auto w-full max-w-[1600px] px-6 xl:px-10">
              <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
                <div className="min-w-0 flex-1">
                  <h1 className="text-[28px] font-[500] leading-[34px] tracking-[-0.025em] text-[#202020]">
                    Brand
                  </h1>
                  <p className="mt-1 text-[14px] leading-5 text-[#777]">
                    Analyze the website once and use the saved visual identity across every campaign.
                  </p>
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  {brandProfile ? (
                    <button
                      type="button"
                      onClick={() => void analyzeWebsite()}
                      disabled={analyzing}
                      className="inline-flex h-[26px] items-center gap-1.5 rounded-md border border-[#d4d4d4] bg-white px-2.5 py-1 text-[12px] font-[450] text-[#343434] transition-colors hover:bg-[#f7f7f7] disabled:cursor-wait disabled:opacity-60"
                    >
                      {analyzing ? (
                        <Loader2 className="h-[14px] w-[14px] animate-spin" strokeWidth={1.7} />
                      ) : (
                        <RefreshCw className="h-[14px] w-[14px]" strokeWidth={1.6} />
                      )}
                      Re-analyze
                    </button>
                  ) : null}

                  <button
                    type="button"
                    onClick={() => router.push(`${basePath}/new?mode=assistant`)}
                    disabled={!brandProfile}
                    className="inline-flex h-[26px] items-center gap-1.5 rounded-md border border-[#32b879] bg-[#3ecf8e] px-2.5 py-1 text-[12px] font-[450] text-[#16372a] transition-colors hover:bg-[#38c786] disabled:cursor-not-allowed disabled:border-[#d8d8d8] disabled:bg-[#f4f4f4] disabled:text-[#9a9a9a]"
                  >
                    <Plus className="h-[14px] w-[14px]" strokeWidth={1.7} />
                    Create campaign
                  </button>
                </div>
              </div>
            </div>
          </header>

          <div className="mx-auto w-full max-w-[1600px] px-6 pb-12 pt-12 xl:px-10">
            <div className="space-y-10">
              <section className="overflow-hidden rounded-lg border border-[#dedede] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.025)]">
                <div className="flex flex-col space-y-1.5 border-b border-[#dedede] bg-white px-4 py-4 md:px-6">
                  <h2 className="font-mono text-[11px] font-semibold uppercase tracking-[0.02em] text-[#2f2f2f]">
                    Analyze website brand
                  </h2>
                </div>

                <div className="border-b border-[#e8e8e8] px-4 py-4 md:px-6">
                  <div className="flex flex-col-reverse gap-2 md:flex-row-reverse md:justify-between md:gap-6">
                    <div className="flex shrink-0 flex-col items-start justify-center md:w-1/2 md:items-end xl:w-2/5">
                      <div className="w-full">
                        <div className="flex h-[34px] w-full items-center rounded-md border border-[#d7d7d7] bg-white transition-colors hover:border-[#c8c8c8] focus-within:border-[#bfbfbf] focus-within:ring-2 focus-within:ring-[#e9e9e9]">
                          <Globe2 className="ml-2 h-[15px] w-[15px] shrink-0 text-[#858585]" strokeWidth={1.55} />
                          <input
                            value={websiteUrl}
                            onChange={(event) => setWebsiteUrl(event.target.value)}
                            placeholder="https://example.com"
                            className="h-full min-w-0 flex-1 bg-transparent px-2 text-[13px] text-[#333] outline-none placeholder:text-[#aaa]"
                          />
                        </div>
                      </div>
                    </div>

                    <div className="order-2 min-w-0 grow">
                      <p className="text-[13px] font-[450] text-[#303030]">Website</p>
                      <p className="mt-0.5 text-[13px] leading-[18px] text-[#7b7b7b]">
                        Bantico checks first-party pages, CSS colors, logo, imagery, illustrations, screenshots and messaging.
                      </p>
                    </div>
                  </div>
                </div>

                <div className="flex flex-col gap-3 px-4 py-4 md:flex-row md:items-center md:justify-between md:px-6">
                  <div className="min-w-0 text-[13px] text-[#7b7b7b]">
                    {analysisError ? (
                      <span className="text-[#a24747]">{analysisError}</span>
                    ) : analysisSuccess ? (
                      <span className="inline-flex items-center gap-1.5 text-[#257953]">
                        <CheckCircle2 className="h-[14px] w-[14px]" strokeWidth={1.7} />
                        {analysisSuccess}
                      </span>
                    ) : brandProfile ? (
                      <span>
                        Brand profile ready{analyzedAt ? ` · Updated ${analyzedAt}` : ""}
                      </span>
                    ) : (
                      <span>Analyze the brand before generating a monthly campaign.</span>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => void analyzeWebsite()}
                    disabled={analyzing}
                    className="inline-flex h-[26px] shrink-0 items-center justify-center gap-1.5 rounded-md border border-[#32b879] bg-[#3ecf8e] px-2.5 py-1 text-[12px] font-[450] text-[#16372a] transition-colors hover:bg-[#38c786] disabled:cursor-wait disabled:opacity-60"
                  >
                    {analyzing ? (
                      <Loader2 className="h-[14px] w-[14px] animate-spin" strokeWidth={1.7} />
                    ) : (
                      <Sparkles className="h-[14px] w-[14px]" strokeWidth={1.6} />
                    )}
                    {analyzing ? "Analyzing..." : brandProfile ? "Analyze again" : "Analyze brand"}
                  </button>
                </div>
              </section>

              <section className="space-y-4">
                <SectionHeader
                  title="Brand colors"
                  description="Hex colors Bantico will use when generating campaign visuals."
                  action={
                    brandProfile?.confidence != null ? (
                      <span className="text-[12px] text-[#8a8a8a]">
                        {brandProfile.confidence}% analysis confidence
                      </span>
                    ) : null
                  }
                />

                <div className="overflow-hidden rounded-lg border border-[#dedede] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
                  {!brandProfile && !loadingBrand ? (
                    <EmptyBrandState />
                  ) : loadingBrand ? (
                    <div className="flex min-h-[100px] items-center justify-center text-[13px] text-[#8a8a8a]">
                      <Loader2 className="mr-2 h-[15px] w-[15px] animate-spin" />
                      Loading brand profile
                    </div>
                  ) : colors.length === 0 ? (
                    <div className="px-4 py-5 text-[13px] text-[#777] md:px-6">
                      No supported brand colors were detected yet.
                    </div>
                  ) : (
                    <>
                      <div className="grid grid-cols-[minmax(180px,1.2fr)_minmax(120px,.7fr)_minmax(120px,.7fr)_110px] border-b border-[#e8e8e8] px-4 py-3 font-mono text-[10px] uppercase tracking-[0.04em] text-[#7c7c7c] md:px-6">
                        <span>Color</span>
                        <span>Hex</span>
                        <span>Role</span>
                        <span>Confidence</span>
                      </div>

                      {colors.map((color, index) => {
                        const hex = normalizeHex(color.value);
                        return (
                          <div
                            key={`${hex}-${color.role}-${index}`}
                            className="grid min-h-[58px] grid-cols-[minmax(180px,1.2fr)_minmax(120px,.7fr)_minmax(120px,.7fr)_110px] items-center border-b border-[#e8e8e8] px-4 py-3 text-[13px] last:border-b-0 md:px-6"
                          >
                            <div className="flex min-w-0 items-center gap-3">
                              <span
                                className="h-7 w-7 shrink-0 rounded-md border border-black/10"
                                style={{ backgroundColor: hex }}
                                aria-label={hex}
                              />
                              <span className="truncate text-[#383838]">{prettifyRole(color.role)}</span>
                            </div>
                            <code className="w-fit rounded border border-[#e2e2e2] bg-white px-1.5 py-0.5 font-mono text-[11px] text-[#333]">
                              {hex}
                            </code>
                            <span className="text-[#626262]">{prettifyRole(color.role)}</span>
                            <span className="text-[#777]">
                              {Number.isFinite(Number(color.confidence))
                                ? `${Number(color.confidence)}%`
                                : "—"}
                            </span>
                          </div>
                        );
                      })}
                    </>
                  )}
                </div>
              </section>

              <section className="space-y-4">
                <SectionHeader
                  title="Visual identity"
                  description="The visual language Bantico should preserve across generated images and campaigns."
                />

                <div className="overflow-hidden rounded-lg border border-[#dedede] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
                  {!brandProfile && !loadingBrand ? (
                    <EmptyBrandState />
                  ) : (
                    <>
                      <DetailRow
                        label="Logo"
                        description="Primary first-party brand mark detected from the website."
                        value={
                          brandProfile?.primaryLogoUrl ? (
                            <div className="flex min-h-[58px] items-center rounded-md border border-[#e0e0e0] bg-white px-3 py-2">
                              <img
                                src={brandProfile.primaryLogoUrl}
                                alt={`${safeString(brandProfile.companyName) || "Brand"} logo`}
                                className="max-h-[44px] max-w-[220px] object-contain object-left"
                              />
                            </div>
                          ) : (
                            <span className="text-[13px] text-[#999]">No primary logo detected</span>
                          )
                        }
                      />

                      <DetailRow
                        label="Overall vibe"
                        description="High-level look and feeling to preserve in generated content."
                        value={<PillList values={brandProfile?.overallVibe} />}
                      />

                      <DetailRow
                        label="Typography"
                        description="Detected font families and typography direction."
                        value={<PillList values={brandProfile?.fontFamilies} />}
                      />

                      <DetailRow
                        label="Illustration style"
                        description="How illustrations should look when Bantico generates them."
                        value={
                          <p className="text-[13px] leading-[19px] text-[#555]">
                            {safeString(brandProfile?.illustrationStyle) || "Not detected"}
                          </p>
                        }
                      />

                      <DetailRow
                        label="Photography style"
                        description="The website's photographic direction and mood."
                        value={
                          <p className="text-[13px] leading-[19px] text-[#555]">
                            {safeString(brandProfile?.photographyStyle) || "Not detected"}
                          </p>
                        }
                      />

                      <DetailRow
                        label="Product UI style"
                        description="How product screenshots and interface visuals should be presented."
                        value={
                          <p className="text-[13px] leading-[19px] text-[#555]">
                            {safeString(brandProfile?.productUiStyle) || "Not detected"}
                          </p>
                        }
                      />

                      <DetailRow
                        label="Icons & shapes"
                        description="Icon treatment, geometry and recurring visual language."
                        value={
                          <div className="space-y-2 text-[13px] leading-[19px] text-[#555]">
                            <p>{safeString(brandProfile?.iconStyle) || "Icon style not detected"}</p>
                            <p>{safeString(brandProfile?.shapeLanguage) || "Shape language not detected"}</p>
                          </div>
                        }
                      />
                    </>
                  )}
                </div>
              </section>

              <section className="space-y-4">
                <SectionHeader
                  title="Brand voice & campaign direction"
                  description="Messaging guidance Bantico will use when writing posts and planning the month."
                />

                <div className="overflow-hidden rounded-lg border border-[#dedede] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
                  {!brandProfile && !loadingBrand ? (
                    <EmptyBrandState />
                  ) : (
                    <>
                      <DetailRow
                        label="Tone of voice"
                        description="How the brand should sound in social content."
                        value={<PillList values={brandProfile?.toneOfVoice} />}
                      />

                      <DetailRow
                        label="Content pillars"
                        description="Recurring themes Bantico can turn into a full month of non-repetitive content."
                        value={<PillList values={brandProfile?.contentPillars} />}
                      />

                      <DetailRow
                        label="Positioning"
                        description="The product or company's core market position from first-party website evidence."
                        value={
                          <p className="text-[13px] leading-[19px] text-[#555]">
                            {safeString(brandProfile?.positioning) || "Not detected"}
                          </p>
                        }
                      />

                      <DetailRow
                        label="Target customers"
                        description="Customer groups the campaign should be written for."
                        value={<PillList values={brandProfile?.targetCustomers} />}
                      />
                    </>
                  )}
                </div>
              </section>

              {brandProfile ? (
                <section className="flex flex-col items-start justify-between gap-4 border-t border-[#e8e8e8] pt-8 md:flex-row md:items-center">
                  <div className="flex items-start gap-3">
                    <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[#dedede] bg-white text-[#666]">
                      <Shapes className="h-[15px] w-[15px]" strokeWidth={1.55} />
                    </div>
                    <div>
                      <p className="text-[14px] font-medium text-[#303030]">Brand profile ready for campaigns</p>
                      <p className="mt-1 max-w-[680px] text-[13px] leading-[19px] text-[#777]">
                        New campaigns can reuse these colors, logo, visual rules and brand voice without analyzing the site again.
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => router.push(`${basePath}/new?mode=assistant`)}
                    className="inline-flex h-[28px] shrink-0 items-center gap-1.5 rounded-md border border-[#32b879] bg-[#3ecf8e] px-3 text-[12px] font-[450] text-[#16372a] transition-colors hover:bg-[#38c786]"
                  >
                    <MessageSquareText className="h-[14px] w-[14px]" strokeWidth={1.6} />
                    Create campaign from brand
                  </button>
                </section>
              ) : null}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
