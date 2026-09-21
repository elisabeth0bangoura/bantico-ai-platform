"use client";

import React, { useEffect, useMemo, useState } from "react";
import { useParams, usePathname, useRouter } from "next/navigation";
import {
  ArrowLeft,
  CalendarClock,
  CalendarDays,
  Check,
  Clipboard,
  ImageIcon,
  Linkedin,
  Loader2,
  MessageCircle,
  Palette,
  RefreshCw,
  Sparkles,
  WandSparkles,
} from "lucide-react";
import {
  collection,
  doc,
  onSnapshot,
  orderBy,
  query,
  type DocumentData,
} from "firebase/firestore";

import { db } from "@/lib/firebaseClient";
import { useWorkspace } from "../../WorkspaceContext";

type CampaignDoc = DocumentData & {
  campaignName?: string;
  campaignSummary?: string;
  campaignGoal?: string;
  previewNarrative?: string;
  monthlyNarrative?: string;
  startDate?: string;
  days?: number;
  status?: string;
  preview?: boolean;
  campaignType?: string;
  platforms?: string[];
  imageGenerationStatus?: string;
  imagesGenerated?: boolean;
  imageGenerationLastSuccessCount?: number;
  imageGenerationLastFailureCount?: number;
  schedulingStatus?: string;
};

type CampaignPost = DocumentData & {
  id: string;
  day?: number;
  date?: string;
  phase?: string;
  contentPillar?: string;
  objective?: string;
  hook?: string;
  linkedinPost?: string;
  redditTitle?: string;
  redditPost?: string;
  cta?: string;
  visualType?: string;
  visualConcept?: string;
  imageHeadline?: string;
  imageSubtext?: string;
  imagePrompt?: string;
  aspectRatio?: string;
  logoPlacement?: string;
  visualFormat?: string;
  usesPeople?: boolean;
  carouselSlideCount?: number;
  imageStatus?: string;
  imageUrl?: string;
  imageStoragePath?: string;
  imageError?: string;
  factualBasis?: string;
  scheduling?: {
    timezone?: string;
    linkedin?: {
      enabled?: boolean;
      status?: string;
      date?: string;
      time?: string;
      publishedUrl?: string;
    };
    reddit?: {
      enabled?: boolean;
      status?: string;
      date?: string;
      time?: string;
      subreddit?: string;
      redditUrl?: string;
    };
  };
};

function safeString(value: unknown) {
  return String(value ?? "").trim();
}

function cleanId(value: unknown) {
  return safeString(value);
}

function getGenerateImagesEndpoint() {
  const explicit = safeString(
    process.env.NEXT_PUBLIC_GENERATE_WEBSITE_CAMPAIGN_IMAGES_URL,
  );

  if (explicit) return explicit;

  const projectId = safeString(
    process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  );

  if (!projectId) return "";

  return `https://europe-west1-${projectId}.cloudfunctions.net/generateWebsiteCampaignImages`;
}

function getGenerateImageEndpoint() {
  const explicit = safeString(
    process.env.NEXT_PUBLIC_GENERATE_WEBSITE_CAMPAIGN_IMAGE_URL,
  );

  if (explicit) return explicit;

  const projectId = safeString(
    process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  );

  if (!projectId) return "";

  return `https://europe-west1-${projectId}.cloudfunctions.net/generateWebsiteCampaignImage`;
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
                ? pathname === basePath || pathname.startsWith(`${basePath}/`)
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

function formatDate(value: unknown) {
  const raw = safeString(value);
  if (!raw) return "";

  const parsed = new Date(`${raw}T12:00:00`);
  if (Number.isNaN(parsed.getTime())) return raw;

  return new Intl.DateTimeFormat("en", {
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(parsed);
}

function formatLabel(value: unknown) {
  const raw = safeString(value)
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!raw) return "";
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

function Skeleton({ className = "" }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={`animate-pulse rounded-md bg-[#f1f1f1] ${className}`}
    />
  );
}

function CampaignPreviewSkeleton() {
  return (
    <div className="space-y-8" aria-label="Loading campaign preview">
      <section className="overflow-hidden rounded-lg border border-[#dedede] bg-white">
        <div className="border-b border-[#dedede] px-4 py-4 md:px-6">
          <Skeleton className="h-3 w-28" />
        </div>

        <div className="grid grid-cols-1 divide-y divide-[#e7e7e7] md:grid-cols-3 md:divide-x md:divide-y-0">
          {[0, 1, 2].map((item) => (
            <div key={item} className="p-5 md:p-6">
              <Skeleton className="h-3 w-16" />
              <Skeleton className="mt-3 h-4 w-4/5" />
              <Skeleton className="mt-2 h-4 w-2/3" />
            </div>
          ))}
        </div>
      </section>

      <section className="space-y-4">
        <div className="flex items-end justify-between gap-4">
          <div>
            <Skeleton className="h-6 w-44" />
            <Skeleton className="mt-2 h-4 w-80 max-w-[70vw]" />
          </div>
          <Skeleton className="h-4 w-16" />
        </div>

        <div className="space-y-6">
          {[0, 1].map((item) => (
            <article
              key={item}
              className="overflow-hidden rounded-lg border border-[#dedede] bg-white"
            >
              <div className="border-b border-[#e5e5e5] px-4 py-4 md:px-5">
                <div className="flex items-center gap-2">
                  <Skeleton className="h-3 w-12" />
                  <Skeleton className="h-3 w-20" />
                  <Skeleton className="h-5 w-16 rounded-full" />
                </div>
                <Skeleton className="mt-3 h-5 w-[62%]" />
                <Skeleton className="mt-2 h-4 w-40" />
              </div>

              <div className="grid grid-cols-1 gap-4 p-4 xl:grid-cols-2 md:p-5">
                <div className="overflow-hidden rounded-lg border border-[#dedede] bg-white">
                  <div className="flex min-h-[45px] items-center justify-between border-b border-[#e7e7e7] px-4 py-2.5">
                    <Skeleton className="h-4 w-24" />
                    <div className="flex gap-2">
                      <Skeleton className="h-[26px] w-20" />
                      <Skeleton className="h-[26px] w-16" />
                    </div>
                  </div>
                  <div className="p-3">
                    <Skeleton className="aspect-[4/5] w-full rounded-md" />
                  </div>
                  <div className="border-t border-[#e7e7e7] p-4 md:p-5">
                    <Skeleton className="h-4 w-full" />
                    <Skeleton className="mt-3 h-4 w-[94%]" />
                    <Skeleton className="mt-3 h-4 w-[88%]" />
                    <Skeleton className="mt-3 h-4 w-[72%]" />
                  </div>
                </div>

                <div className="overflow-hidden rounded-lg border border-[#dedede] bg-white">
                  <div className="flex min-h-[45px] items-center justify-between border-b border-[#e7e7e7] px-4 py-2.5">
                    <Skeleton className="h-4 w-20" />
                    <Skeleton className="h-[26px] w-16" />
                  </div>
                  <div className="p-4 md:p-5">
                    <Skeleton className="h-5 w-[78%]" />
                    <Skeleton className="mt-5 h-4 w-full" />
                    <Skeleton className="mt-3 h-4 w-[95%]" />
                    <Skeleton className="mt-3 h-4 w-[87%]" />
                    <Skeleton className="mt-6 h-4 w-[92%]" />
                    <Skeleton className="mt-3 h-4 w-[76%]" />
                  </div>
                </div>
              </div>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    if (!text) return;

    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    } catch {
      // Clipboard permissions should not block the page.
    }
  }

  return (
    <button
      type="button"
      onClick={() => void copy()}
      className="inline-flex h-[26px] items-center gap-1.5 rounded-md border border-[#d5d5d5] bg-white px-2.5 text-[11.5px] font-[450] text-[#555] hover:bg-[#f7f7f7]"
    >
      {copied ? (
        <Check className="h-[13px] w-[13px]" strokeWidth={1.8} />
      ) : (
        <Clipboard className="h-[13px] w-[13px]" strokeWidth={1.6} />
      )}
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

function TextPostCard({
  platform,
  title,
  text,
}: {
  platform: "LinkedIn" | "Reddit";
  title?: string;
  text: string;
}) {
  const isLinkedIn = platform === "LinkedIn";
  const copyText = title ? `${title}\n\n${text}` : text;

  return (
    <div className="overflow-hidden rounded-lg border border-[#dedede] bg-white">
      <div className="flex min-h-[45px] items-center justify-between gap-3 border-b border-[#e7e7e7] px-4 py-2.5">
        <div className="flex items-center gap-2">
          {isLinkedIn ? (
            <Linkedin className="h-[15px] w-[15px] text-[#555]" strokeWidth={1.65} />
          ) : (
            <MessageCircle className="h-[15px] w-[15px] text-[#555]" strokeWidth={1.65} />
          )}
          <span className="text-[13px] font-medium text-[#303030]">{platform}</span>
          {!isLinkedIn ? (
            <span className="rounded-full border border-[#dfdfdf] px-2 py-[2px] text-[10px] font-medium text-[#777]">
              Text only
            </span>
          ) : null}
        </div>

        <CopyButton text={copyText} />
      </div>

      <div className="p-4 md:p-5">
        {title ? (
          <p className="mb-3 text-[14px] font-semibold leading-5 text-[#2f2f2f]">
            {title}
          </p>
        ) : null}

        <div className="whitespace-pre-wrap text-[13px] leading-[21px] text-[#3f3f3f]">
          {text || "No text generated."}
        </div>
      </div>
    </div>
  );
 }

function LinkedInPostCard({
  post,
  text,
  generating,
  onGenerate,
}: {
  post: CampaignPost;
  text: string;
  generating: boolean;
  onGenerate: () => void;
}) {
  const imageUrl = safeString(post.imageUrl);
  const imageStatus = safeString(post.imageStatus) || "not_generated";
  const ready = imageStatus === "ready" && Boolean(imageUrl);
  const currentlyGenerating = imageStatus === "generating" || generating;
  const failed = imageStatus === "failed";
  const isCarousel = post.visualFormat === "carousel_cover";

  return (
    <div className="overflow-hidden rounded-lg border border-[#dedede] bg-white">
      <div className="flex min-h-[45px] items-center justify-between gap-3 border-b border-[#e7e7e7] px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <Linkedin className="h-[15px] w-[15px] shrink-0 text-[#555]" strokeWidth={1.65} />
          <span className="truncate text-[13px] font-medium text-[#303030]">
            LinkedIn
          </span>
          {isCarousel ? (
            <span className="shrink-0 rounded-full border border-[#dfdfdf] px-2 py-[2px] text-[10px] font-medium text-[#777]">
              Carousel cover
            </span>
          ) : null}
          {post.usesPeople === false ? (
            <span className="hidden shrink-0 rounded-full border border-[#dfdfdf] px-2 py-[2px] text-[10px] font-medium text-[#777] sm:inline-flex">
              No people
            </span>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={onGenerate}
            disabled={currentlyGenerating}
            className="inline-flex h-[26px] shrink-0 items-center gap-1.5 rounded-md border border-[#d5d5d5] bg-white px-2.5 text-[11.5px] font-[450] text-[#555] transition-colors hover:bg-[#f7f7f7] disabled:cursor-not-allowed disabled:opacity-55"
          >
            {currentlyGenerating ? (
              <Loader2 className="h-[13px] w-[13px] animate-spin" />
            ) : ready ? (
              <RefreshCw className="h-[13px] w-[13px]" strokeWidth={1.65} />
            ) : (
              <WandSparkles className="h-[13px] w-[13px]" strokeWidth={1.65} />
            )}
            {currentlyGenerating ? "Generating" : ready ? "Regenerate" : "Generate"}
          </button>

          <CopyButton text={text} />
        </div>
      </div>

      {ready ? (
        <div className="bg-[#fafafa] p-3">
          <div className="mx-auto max-w-[760px] overflow-hidden rounded-md border border-[#e4e4e4] bg-white">
            <img
              src={imageUrl}
              alt={safeString(post.imageHeadline) || `LinkedIn campaign visual for day ${post.day || ""}`}
              className="block h-auto w-full object-contain"
              loading="lazy"
            />
          </div>
        </div>
      ) : currentlyGenerating ? (
        <div className="bg-[#fafafa] p-3">
          <div className="mx-auto max-w-[760px] overflow-hidden rounded-md border border-[#e4e4e4] bg-white p-3">
            <Skeleton className="aspect-[4/5] w-full rounded-md" />
          </div>
          <div className="mx-auto mt-3 max-w-[760px]">
            <Skeleton className="h-3 w-40" />
            <Skeleton className="mt-2 h-3 w-64 max-w-[70%]" />
          </div>
        </div>
      ) : failed ? (
        <div className="flex min-h-[180px] flex-col items-center justify-center px-6 text-center">
          <p className="text-[13px] font-medium text-[#9b4646]">Image generation failed</p>
          <p className="mt-1 max-w-[520px] text-[12px] leading-[18px] text-[#8a8a8a]">
            {safeString(post.imageError) || "Try generating this visual again."}
          </p>
        </div>
      ) : (
        <div className="flex min-h-[220px] flex-col items-center justify-center px-6 text-center">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-[#dedede] bg-white text-[#666]">
            <ImageIcon className="h-[18px] w-[18px]" strokeWidth={1.5} />
          </div>
          <p className="mt-3 text-[13px] font-medium text-[#444]">Visual ready to generate</p>
          <p className="mt-1 max-w-[520px] text-[12px] leading-[18px] text-[#898989]">
            {safeString(post.visualConcept) || "The campaign already contains a brand-aware LinkedIn visual direction for this post."}
          </p>
        </div>
      )}

      <div className="border-t border-[#e7e7e7] px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[#8a8a8a]">
          <span>{formatLabel(post.visualType) || "LinkedIn creative"}</span>
          {post.aspectRatio ? <span>{safeString(post.aspectRatio)}</span> : null}
          {post.imageHeadline ? (
            <span className="min-w-0 truncate text-[#686868]">
              “{safeString(post.imageHeadline)}”
            </span>
          ) : null}
        </div>
      </div>

      <div className="border-t border-[#e7e7e7] p-4 md:p-5">
        <div className="whitespace-pre-wrap text-[13px] leading-[21px] text-[#3f3f3f]">
          {text || "No LinkedIn text generated."}
        </div>
      </div>
    </div>
  );
}

export default function CampaignPreviewPage() {
  const router = useRouter();
  const pathname = usePathname() || "/content";
  const params = useParams<{ campaignId?: string | string[] }>();

  const basePath = pathname.startsWith("/admin/")
    ? "/admin/content"
    : "/content";

  const campaignId = cleanId(
    Array.isArray(params?.campaignId)
      ? params?.campaignId?.[0]
      : params?.campaignId,
  );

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

  const campaignRef = useMemo(() => {
    if (!workspaceRef || !campaignId) return null;
    return doc(workspaceRef, "Campaigns", campaignId);
  }, [workspaceRef, campaignId]);

  const [campaign, setCampaign] = useState<CampaignDoc | null>(null);
  const [posts, setPosts] = useState<CampaignPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showVisualPlans, setShowVisualPlans] = useState(false);
  const [generatingImages, setGeneratingImages] = useState(false);
  const [generatingPostId, setGeneratingPostId] = useState<string | null>(null);
  const [generationError, setGenerationError] = useState<string | null>(null);

  useEffect(() => {
    if (!campaignRef || !currentUser?.uid) {
      setCampaign(null);
      setPosts([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);

    let campaignReady = false;
    let postsReady = false;

    const publishReady = () => {
      if (campaignReady && postsReady) setLoading(false);
    };

    const unsubscribeCampaign = onSnapshot(
      campaignRef,
      (snapshot) => {
        setCampaign(
          snapshot.exists()
            ? (snapshot.data() as CampaignDoc)
            : null,
        );
        campaignReady = true;
        publishReady();
      },
      (snapshotError) => {
        console.error("Failed to load campaign:", snapshotError);
        setError("Could not load this campaign.");
        campaignReady = true;
        publishReady();
      },
    );

    const unsubscribePosts = onSnapshot(
      query(collection(campaignRef, "Posts"), orderBy("day", "asc")),
      (snapshot) => {
        setPosts(
          snapshot.docs.map((postDocument) => ({
            id: postDocument.id,
            ...(postDocument.data() as DocumentData),
          })) as CampaignPost[],
        );
        postsReady = true;
        publishReady();
      },
      (snapshotError) => {
        console.error("Failed to load campaign posts:", snapshotError);
        setError("Could not load the campaign posts.");
        postsReady = true;
        publishReady();
      },
    );

    return () => {
      unsubscribeCampaign();
      unsubscribePosts();
    };
  }, [campaignRef, currentUser?.uid]);

  const campaignName =
    safeString(campaign?.campaignName) ||
    "Campaign preview";

  const campaignSummary =
    safeString(campaign?.campaignSummary) ||
    safeString(campaign?.previewNarrative) ||
    "Review the 5 generated days before expanding this campaign.";

  const readyImageCount = posts.filter(
    (post) => post.imageStatus === "ready" && safeString(post.imageUrl),
  ).length;

  const backendGenerating =
    campaign?.imageGenerationStatus === "generating" ||
    posts.some((post) => post.imageStatus === "generating");

  async function generateAllImages() {
    if (!currentUser || !organisationId || !workspaceId || !campaignId) {
      setGenerationError("Workspace authentication is not ready yet.");
      return;
    }

    const endpoint = getGenerateImagesEndpoint();
    if (!endpoint) {
      setGenerationError(
        "Missing NEXT_PUBLIC_FIREBASE_PROJECT_ID or NEXT_PUBLIC_GENERATE_WEBSITE_CAMPAIGN_IMAGES_URL.",
      );
      return;
    }

    setGeneratingImages(true);
    setGenerationError(null);

    try {
      const idToken = await currentUser.getIdToken();
      const force = readyImageCount === posts.length && posts.length > 0;

      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${idToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          organisationId,
          workspaceId,
          campaignId,
          count: 5,
          force,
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
            `Image generation failed with HTTP ${response.status}.`,
        );
      }
    } catch (requestError) {
      console.error("Campaign image generation failed:", requestError);
      setGenerationError(
        requestError instanceof Error
          ? requestError.message
          : "Could not generate the LinkedIn images.",
      );
    } finally {
      setGeneratingImages(false);
    }
  }

  async function generateSingleImage(postId: string) {
    if (!currentUser || !organisationId || !workspaceId || !campaignId) {
      setGenerationError("Workspace authentication is not ready yet.");
      return;
    }

    const endpoint = getGenerateImageEndpoint();
    if (!endpoint) {
      setGenerationError(
        "Missing NEXT_PUBLIC_FIREBASE_PROJECT_ID or NEXT_PUBLIC_GENERATE_WEBSITE_CAMPAIGN_IMAGE_URL.",
      );
      return;
    }

    setGeneratingPostId(postId);
    setGenerationError(null);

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
          campaignId,
          postId,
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
            `Image generation failed with HTTP ${response.status}.`,
        );
      }
    } catch (requestError) {
      console.error("Single campaign image generation failed:", requestError);
      setGenerationError(
        requestError instanceof Error
          ? requestError.message
          : "Could not generate this LinkedIn image.",
      );
    } finally {
      setGeneratingPostId(null);
    }
  }

  return (
    <div
      className="mt-12 flex h-[calc(100dvh-48px)] min-h-0 w-full overflow-hidden bg-white text-[#262626]"
      data-bantico-campaign-preview-shell="true"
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

              <div className="flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between">
                <div className="min-w-0 flex-1">
                  <div className="mb-2 flex flex-wrap items-center gap-2">
                    <span className="rounded-full border border-[#dcdcdc] bg-white px-2 py-[2px] text-[10.5px] font-medium text-[#707070]">
                      5-day preview
                    </span>
                    <span className="rounded-full border border-[#dcdcdc] bg-white px-2 py-[2px] text-[10.5px] font-medium text-[#707070]">
                      LinkedIn + Reddit
                    </span>
                    <span className="rounded-full border border-[#dcdcdc] bg-white px-2 py-[2px] text-[10.5px] font-medium text-[#707070]">
                      {readyImageCount} / 5 LinkedIn visuals
                    </span>
                  </div>

                  <h1 className="text-[28px] font-[500] leading-[34px] tracking-[-0.025em] text-[#202020]">
                    {campaignName}
                  </h1>
                  <p className="mt-1 max-w-[900px] text-[14px] leading-5 text-[#777]">
                    {campaignSummary}
                  </p>
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowVisualPlans((current) => !current)}
                    className="inline-flex h-[28px] items-center gap-1.5 rounded-md border border-[#d4d4d4] bg-white px-2.5 text-[12px] font-[450] text-[#3f3f3f] hover:bg-[#f7f7f7]"
                  >
                    <Sparkles className="h-[14px] w-[14px]" strokeWidth={1.55} />
                    {showVisualPlans ? "Hide visual plans" : "Show visual plans"}
                  </button>

                  <button
                    type="button"
                    onClick={() => void generateAllImages()}
                    disabled={generatingImages || backendGenerating || posts.length === 0}
                    className="inline-flex h-[28px] items-center gap-1.5 rounded-md border border-[#2fa36b] bg-[#3ecf8e] px-3 text-[12px] font-medium text-[#103b2a] transition-colors hover:bg-[#36c484] disabled:cursor-not-allowed disabled:opacity-55"
                  >
                    {generatingImages || backendGenerating ? (
                      <Loader2 className="h-[14px] w-[14px] animate-spin" />
                    ) : readyImageCount === posts.length && posts.length > 0 ? (
                      <RefreshCw className="h-[14px] w-[14px]" strokeWidth={1.65} />
                    ) : (
                      <WandSparkles className="h-[14px] w-[14px]" strokeWidth={1.65} />
                    )}
                    {generatingImages || backendGenerating
                      ? "Generating visuals"
                      : readyImageCount === posts.length && posts.length > 0
                        ? "Regenerate 5 images"
                        : "Generate 5 LinkedIn images"}
                  </button>

                  <button
                    type="button"
                    onClick={() => router.push(`${basePath}/${campaignId}/schedule`)}
                    disabled={posts.length === 0}
                    className="inline-flex h-[28px] items-center gap-1.5 rounded-md border border-[#2a2a2a] bg-[#242424] px-3 text-[12px] font-medium text-white transition-colors hover:bg-[#151515] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <CalendarClock className="h-[14px] w-[14px]" strokeWidth={1.65} />
                    {campaign?.schedulingStatus === "scheduled"
                      ? "Edit schedule"
                      : "Continue to schedule"}
                    <span aria-hidden="true">→</span>
                  </button>

                </div>
              </div>
            </div>
          </header>

          <div className="mx-auto w-full max-w-[1600px] px-6 pb-12 pt-12 xl:px-10">
            {generationError ? (
              <div className="mb-5 rounded-lg border border-[#ead0d0] bg-white px-4 py-3 text-[12.5px] text-[#a24747]">
                {generationError}
              </div>
            ) : null}

            {loading ? (
              <CampaignPreviewSkeleton />
            ) : error ? (
              <div className="rounded-lg border border-[#ead0d0] bg-white px-5 py-4 text-[13px] text-[#a24747]">
                {error}
              </div>
            ) : !campaign ? (
              <div className="rounded-lg border border-[#dedede] bg-white px-5 py-8 text-center text-[13px] text-[#808080]">
                Campaign not found.
              </div>
            ) : (
              <div className="space-y-8">
                <section className="overflow-hidden rounded-lg border border-[#dedede] bg-white">
                  <div className="flex items-center border-b border-[#dedede] px-4 py-4 md:px-6">
                    <h2 className="font-mono text-[11px] font-semibold uppercase tracking-[0.02em] text-[#2f2f2f]">
                      Preview summary
                    </h2>
                  </div>

                  <div className="grid grid-cols-1 divide-y divide-[#e7e7e7] md:grid-cols-3 md:divide-x md:divide-y-0">
                    <div className="p-5 md:p-6">
                      <p className="text-[12px] text-[#8a8a8a]">Goal</p>
                      <p className="mt-1 text-[13px] leading-[19px] text-[#3c3c3c]">
                        {safeString(campaign.campaignGoal) || "Brand awareness and education"}
                      </p>
                    </div>
                    <div className="p-5 md:p-6">
                      <p className="text-[12px] text-[#8a8a8a]">Start</p>
                      <p className="mt-1 text-[13px] leading-[19px] text-[#3c3c3c]">
                        {formatDate(campaign.startDate) || "Not set"}
                      </p>
                    </div>
                    <div className="p-5 md:p-6">
                      <p className="text-[12px] text-[#8a8a8a]">Generated</p>
                      <p className="mt-1 text-[13px] leading-[19px] text-[#3c3c3c]">
                        {posts.length} days · 2 platform versions per day
                      </p>
                    </div>
                  </div>
                </section>

                <section className="space-y-4">
                  <div className="flex items-end justify-between gap-4">
                    <div>
                      <h2 className="text-[18px] font-[500] leading-7 text-[#262626]">
                        Generated content
                      </h2>
                      <p className="mt-0.5 text-[13px] text-[#8a8a8a]">
                        LinkedIn gets one brand-aware visual per day. Reddit stays text-only.
                      </p>
                    </div>
                    <span className="text-[12px] text-[#929292]">
                      {posts.length} / 5 days
                    </span>
                  </div>

                  <div className="space-y-6">
                    {posts.map((post, index) => {
                      const day = Number(post.day) || index + 1;
                      const linkedIn = safeString(post.linkedinPost);
                      const reddit = safeString(post.redditPost);
                      const redditTitle = safeString(post.redditTitle);

                      return (
                        <article
                          key={post.id}
                          className="overflow-hidden rounded-lg border border-[#dedede] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.018)]"
                        >
                          <div className="flex flex-col gap-3 border-b border-[#e5e5e5] px-4 py-4 md:flex-row md:items-center md:justify-between md:px-5">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-mono text-[10.5px] font-semibold uppercase text-[#777]">
                                  Day {day}
                                </span>
                                {post.date ? (
                                  <span className="text-[12px] text-[#929292]">
                                    {formatDate(post.date)}
                                  </span>
                                ) : null}
                                {post.phase ? (
                                  <span className="rounded-full border border-[#dfdfdf] px-2 py-[2px] text-[10px] font-medium text-[#737373]">
                                    {formatLabel(post.phase)}
                                  </span>
                                ) : null}
                              </div>

                              <h3 className="mt-1.5 text-[15px] font-medium leading-5 text-[#2f2f2f]">
                                {safeString(post.hook) || safeString(post.contentPillar) || `Day ${day}`}
                              </h3>

                              {post.contentPillar ? (
                                <p className="mt-1 text-[12.5px] text-[#878787]">
                                  {safeString(post.contentPillar)}
                                </p>
                              ) : null}

                              {post.scheduling?.linkedin?.status || post.scheduling?.reddit?.status ? (
                                <div className="mt-2 flex flex-wrap items-center gap-2">
                                  {post.scheduling?.linkedin?.enabled !== false && post.scheduling?.linkedin?.status ? (
                                    <span className="rounded-full border border-[#d9e9df] bg-[#f7fcf9] px-2 py-[2px] text-[10px] font-medium text-[#43755a]">
                                      LinkedIn · {formatLabel(post.scheduling.linkedin.status)}
                                      {post.scheduling.linkedin.time ? ` ${safeString(post.scheduling.linkedin.time)}` : ""}
                                    </span>
                                  ) : null}

                                  {post.scheduling?.reddit?.enabled !== false && post.scheduling?.reddit?.status ? (
                                    <span className="rounded-full border border-[#dedede] bg-[#fafafa] px-2 py-[2px] text-[10px] font-medium text-[#666]">
                                      Reddit · {formatLabel(post.scheduling.reddit.status)}
                                      {post.scheduling.reddit.time ? ` ${safeString(post.scheduling.reddit.time)}` : ""}
                                      {post.scheduling.reddit.subreddit ? ` · r/${safeString(post.scheduling.reddit.subreddit).replace(/^r\//i, "")}` : ""}
                                    </span>
                                  ) : null}
                                </div>
                              ) : null}
                            </div>
                          </div>

                          <div className="grid grid-cols-1 gap-4 p-4 xl:grid-cols-2 md:p-5">
                            <LinkedInPostCard
                              post={post}
                              text={linkedIn}
                              generating={generatingPostId === post.id}
                              onGenerate={() => void generateSingleImage(post.id)}
                            />

                            <TextPostCard
                              platform="Reddit"
                              title={redditTitle}
                              text={reddit}
                            />
                          </div>

                          {showVisualPlans ? (
                            <div className="border-t border-[#e7e7e7] px-4 py-4 md:px-5">
                              <div className="flex items-start gap-3">
                                <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[#e0e0e0] bg-white text-[#717171]">
                                  <Sparkles className="h-[14px] w-[14px]" strokeWidth={1.55} />
                                </div>
                                <div className="min-w-0">
                                  <p className="text-[12px] font-medium text-[#555]">
                                    LinkedIn visual direction
                                  </p>
                                  <p className="mt-1 text-[12.5px] leading-[19px] text-[#7b7b7b]">
                                    {safeString(post.visualConcept) || "No visual concept prepared."}
                                  </p>
                                  {post.imageHeadline ? (
                                    <p className="mt-2 text-[12px] text-[#8b8b8b]">
                                      Image text: <span className="text-[#555]">{safeString(post.imageHeadline)}</span>
                                    </p>
                                  ) : null}
                                </div>
                              </div>
                            </div>
                          ) : null}
                        </article>
                      );
                    })}
                  </div>
                </section>
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
