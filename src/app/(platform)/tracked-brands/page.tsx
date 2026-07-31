"use client";

import React, {
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  collection,
  doc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  type DocumentData,
} from "firebase/firestore";
import { getAuth, onAuthStateChanged, type User } from "firebase/auth";
import { Globe2, Plus, Trophy } from "lucide-react";

import { app, db } from "@/lib/firebaseClient";
import TrackedBrandPresenceMiniChart from "./TrackedBrandMiniChart";
import CreateTrackedBrandModal, {
  type BrandType as CreateBrandType,
  type CreateTrackedBrandInput,
} from "./TrackBrandModal";
import DeleteTrackedBrandButton from "./DeleteBrand";

const BRANDFETCH_TOKEN = "1idHhyM4UatCQKFblcg";

type BrandType = CreateBrandType;

type TrackedBrandDoc = {
  id: string;
  type?: BrandType;
  displayName?: string;
  trackedNames?: string[];
  aliases?: string[];
  domains?: string[];
  domain?: string;
  logoUrl?: string | null;
  mentions?: number;
  active?: boolean;
  archived?: boolean;
  deleted?: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
};

type TrackedBrandCardData = {
  id: string;
  type: BrandType;
  displayName: string;
  primaryDomain: string;
  trackedNames: string[];
  aliases: string[];
  domains: string[];
  logoUrl?: string | null;
  mentions: number;
};
type SaveTrackedBrandInput = Partial<TrackedBrandCardData> &
  Partial<CreateTrackedBrandInput>;


const SUGGESTED_BRANDS: TrackedBrandCardData[] = [
  {
    id: "suggested-gummysearch",
    type: "competitor",
    displayName: "GummySearch",
    primaryDomain: "gummysearch.com",
    trackedNames: ["GummySearch", "Gummy Search", "gummysearch.com"],
    aliases: ["Gummy Search"],
    domains: ["gummysearch.com"],
    mentions: 68,
  },
  {
    id: "suggested-syften",
    type: "competitor",
    displayName: "Syften",
    primaryDomain: "syften.com",
    trackedNames: ["Syften", "syften.com"],
    aliases: [],
    domains: ["syften.com"],
    mentions: 54,
  },
  {
    id: "suggested-f5bot",
    type: "competitor",
    displayName: "F5Bot",
    primaryDomain: "f5bot.com",
    trackedNames: ["F5Bot", "F5 Bot", "f5bot.com"],
    aliases: ["F5 Bot"],
    domains: ["f5bot.com"],
    mentions: 35,
  },
  {
    id: "suggested-brand24",
    type: "competitor",
    displayName: "Brand24",
    primaryDomain: "brand24.com",
    trackedNames: ["Brand24", "Brand 24", "brand24.com"],
    aliases: ["Brand 24"],
    domains: ["brand24.com"],
    mentions: 28,
  },
];

function safeString(value: unknown) {
  return String(value ?? "").trim();
}

function slugifyBrandName(value: string) {
  return (
    value
      .trim()
      .toLowerCase()
      .replace(/https?:\/\//g, "")
      .replace(/www\./g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "brand"
  );
}

function normalizeDomain(domain: string) {
  return domain
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/^www\./i, "")
    .replace(/\/+$/g, "")
    .toLowerCase();
}

function prettyNameFromDomain(domain: string) {
  const clean = normalizeDomain(domain);
  const first = clean.split(".")[0] || "Brand";

  return first
    .replace(/[-_]+/g, " ")
    .split(" ")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}


function getBrandLogoSrc(domain: string) {
  const clean = normalizeDomain(domain);

  if (!clean) return "";

  return `https://cdn.brandfetch.io/domain/${clean}/w/80/h/80/icon?c=${BRANDFETCH_TOKEN}`;
}

function BrandAvatar({ brand }: { brand: TrackedBrandCardData }) {
  const logoSrc = brand.logoUrl || getBrandLogoSrc(brand.primaryDomain);
  const initial = brand.displayName.trim().charAt(0).toUpperCase() || "B";

  return (
    <div className="flex size-7 shrink-0 items-center justify-center overflow-hidden rounded-full border border-black/[0.06] bg-white">
      {logoSrc ? (
        <img
          alt=""
          className="h-full w-full scale-[1.22] rounded-full object-cover"
          src={logoSrc}
          draggable={false}
          onError={(event) => {
            event.currentTarget.style.display = "none";
            const fallback = event.currentTarget
              .nextElementSibling as HTMLElement | null;
            if (fallback) fallback.style.display = "flex";
          }}
        />
      ) : null}

      <span
        className={[
          "h-full w-full items-center justify-center rounded-full bg-[#F5F5F5] text-[10px] font-semibold text-[#181925]",
          logoSrc ? "hidden" : "flex",
        ].join(" ")}
      >
        {initial}
      </span>
    </div>
  );
}


function TrackedBrandCard({
  brand,
  ownBrandMentions,
  ownerUidForReads,
}: {
  brand: TrackedBrandCardData;
  ownBrandMentions: number;
  ownerUidForReads: string;
}) {
  const mentionShare = Math.min(100, Math.max(0, Math.round(brand.mentions * 2.6)));
  const competitorDifference = brand.mentions - ownBrandMentions;
  const differenceLabel =
    brand.type === "own_brand"
      ? "Baseline"
      : competitorDifference > 0
        ? `+${competitorDifference} ahead`
        : competitorDifference < 0
          ? `${Math.abs(competitorDifference)} behind`
          : "Same level";
  const matchedSignals = Math.max(
    1,
    new Set([
      brand.displayName,
      ...brand.trackedNames,
      ...brand.aliases,
      ...brand.domains,
    ].filter(Boolean)).size,
  );

  return (
    <div className="group flex h-[196px] w-full flex-col justify-between overflow-hidden rounded-2xl bg-white shadow-[0px_1px_3px_rgba(0,0,0,0.08),0px_0px_0px_1px_rgba(0,0,0,0.02)] transition-shadow hover:shadow-[0px_1px_3px_rgba(0,0,0,0.06),0px_8px_16px_rgba(0,0,0,0.06),0px_0px_0px_1px_rgba(0,0,0,0.03)]">
      <div>
        <div className="flex items-center gap-2 p-4 pb-0">
          <BrandAvatar brand={brand} />

          <div className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-sm font-semibold text-[#181925]">
              {brand.displayName}
            </span>
            <span className="truncate text-xs font-medium text-[#999999]">
              {brand.primaryDomain || "No domain"}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <span className="flex shrink-0 items-center gap-1 text-sm font-medium text-[#B3B3B3]">
              <Globe2 size={16} strokeWidth={1.5} />
              <span>{brand.mentions}</span>
            </span>

            <DeleteTrackedBrandButton
              ownerUidForReads={ownerUidForReads}
              trackedBrandId={brand.id}
              brandName={brand.displayName}
              variant="icon"
            />
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2 px-4 pt-4">
          <div className="min-w-0">
            <div className="text-[10px] font-medium uppercase tracking-[0.06em] text-[#B3B3B3]">
              Mention share
            </div>
            <div className="mt-1 text-[12px] font-semibold leading-none tracking-[-0.02em] text-[#181925]">
              {mentionShare}%
            </div>
          </div>

          <div className="min-w-0">
            <div className="text-[10px] font-medium uppercase tracking-[0.06em] text-[#B3B3B3]">
              Difference
            </div>
            <div
              className={[
                "mt-1 truncate text-[12px] font-semibold leading-none tracking-[-0.02em]",
                brand.type === "competitor" && competitorDifference > 0
                  ? "text-[#FF5A1F]"
                  : "text-[#181925]",
              ].join(" ")}
            >
              {differenceLabel}
            </div>
          </div>

          <div className="min-w-0">
            <div className="text-[10px] font-medium uppercase tracking-[0.06em] text-[#B3B3B3]">
              Tracked terms
            </div>
            <div className="mt-1 text-[12px] font-semibold leading-none tracking-[-0.02em] text-[#181925]">
              {matchedSignals}
            </div>
          </div>
        </div>

      </div>

      <div className="pt-1">
        <TrackedBrandPresenceMiniChart
          visibility={mentionShare}
          type={brand.type}
        />
      </div>
    </div>
  );
}

function SuggestedBrandCard({
  brand,
  onTrack,
}: {
  brand: TrackedBrandCardData;
  onTrack: (brand: TrackedBrandCardData) => void;
}) {
  return (
    <div className="flex h-[150px] w-full flex-col justify-between overflow-hidden rounded-2xl bg-white shadow-[0px_1px_3px_rgba(0,0,0,0.08),0px_0px_0px_1px_rgba(0,0,0,0.02)]">
      <div className="flex items-start justify-between gap-3 p-4">
        <div className="min-w-0">
          <BrandAvatar brand={brand} />
          <div className="mt-3 truncate text-sm font-medium text-[#181925]">
            {brand.displayName}
          </div>
          <div className="mt-0.5 truncate text-xs font-medium text-[#999999]">
            {brand.mentions} Reddit mentions
          </div>
        </div>
      </div>

      <div className="flex items-center gap-2 px-4 pb-4">
        <button
          type="button"
          onClick={() => onTrack(brand)}
          className="flex h-8 items-center justify-center rounded-full bg-black px-4 text-sm font-medium text-white transition active:scale-[0.99]"
        >
          Track
        </button>
        <button
          type="button"
          className="flex h-8 items-center justify-center rounded-full bg-black/[0.04] px-4 text-sm font-medium text-[#666666] transition hover:bg-black/[0.06]"
        >
          Reject
        </button>
      </div>
    </div>
  );
}

export default function TrackedBrandsPage() {
  const [user, setUser] = useState<User | null>(null);
  const [brands, setBrands] = useState<TrackedBrandDoc[]>([]);
  const [loading, setLoading] = useState(true);

  const [createOpen, setCreateOpen] = useState(false);
  const [createBrandType, setCreateBrandType] = useState<BrandType>("competitor");
  const [creatingBrand, setCreatingBrand] = useState(false);

  useEffect(() => {
    const auth = getAuth(app);

    return onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setLoading(false);
    });
  }, []);

  useEffect(() => {
    if (!user?.uid) {
      setBrands([]);
      return;
    }

    const brandsQuery = query(
      collection(db, "businesses", user.uid, "TrackedBrands"),
      orderBy("createdAt", "desc"),
    );

    const unsubscribe = onSnapshot(
      brandsQuery,
      (snap) => {
        const rows = snap.docs.map((brandDoc) => ({
          id: brandDoc.id,
          ...(brandDoc.data() as DocumentData),
        })) as TrackedBrandDoc[];

        setBrands(
          rows.filter(
            (brand) =>
              brand.active !== false &&
              brand.archived !== true &&
              brand.deleted !== true,
          ),
        );
      },
      (error) => {
        console.error("Failed to load tracked brands:", error);
        setBrands([]);
      },
    );

    return () => unsubscribe();
  }, [user?.uid]);


  const trackedBrands = useMemo<TrackedBrandCardData[]>(() => {
    return brands.map((brand) => {
      const domains = Array.isArray(brand.domains)
        ? brand.domains.map(normalizeDomain).filter(Boolean)
        : [];
      const primaryDomain = normalizeDomain(brand.domain || domains[0] || "");
      const displayName =
        safeString(brand.displayName) || prettyNameFromDomain(primaryDomain);
      const aliases = Array.isArray(brand.aliases)
        ? brand.aliases.map(safeString).filter(Boolean)
        : [];
      const trackedNames = Array.isArray(brand.trackedNames)
        ? brand.trackedNames.map(safeString).filter(Boolean)
        : [displayName, ...aliases, primaryDomain].filter(Boolean);

      return {
        id: brand.id,
        type: brand.type === "own_brand" ? "own_brand" : "competitor",
        displayName,
        primaryDomain,
        trackedNames,
        aliases,
        domains: primaryDomain
          ? Array.from(new Set([primaryDomain, ...domains]))
          : domains,
        logoUrl: brand.logoUrl || null,
        mentions: Number(brand.mentions || 0),
      };
    });
  }, [brands]);

  const trackedBrandIds = useMemo(() => {
    return new Set(
      trackedBrands.flatMap((brand) => [
        brand.displayName.toLowerCase(),
        brand.primaryDomain.toLowerCase(),
      ]),
    );
  }, [trackedBrands]);

  const suggestedBrands = useMemo(() => {
    return SUGGESTED_BRANDS.filter(
      (brand) =>
        !trackedBrandIds.has(brand.displayName.toLowerCase()) &&
        !trackedBrandIds.has(brand.primaryDomain.toLowerCase()),
    );
  }, [trackedBrandIds]);

  const ownBrandMentions = Math.max(
    0,
    ...trackedBrands
      .filter((brand) => brand.type === "own_brand")
      .map((brand) => brand.mentions),
  );
  const trackedUsageLabel = loading
    ? "loading brands"
    : `${trackedBrands.length} brand${trackedBrands.length === 1 ? "" : "s"} tracked`;

  function openCreateModal(type: BrandType = "competitor") {
    setCreateBrandType(type);
    setCreateOpen(true);
  }

  function closeCreateModal() {
    if (creatingBrand) return;
    setCreateOpen(false);
  }

  async function saveTrackedBrand(input?: SaveTrackedBrandInput) {
    if (!user?.uid || creatingBrand) return;

    const cleanDisplayName = safeString(input?.displayName);
    const primaryDomain = normalizeDomain(input?.primaryDomain || "");
    const inputAliases = input?.aliases || [];
    const domains = Array.from(
      new Set(
        [primaryDomain, ...(input?.domains || [])]
          .map(normalizeDomain)
          .filter(Boolean),
      ),
    );
    const trackedNames = Array.from(
      new Set(
        [
          cleanDisplayName,
          ...inputAliases,
          ...domains,
          ...(input?.trackedNames || []),
        ]
          .map(safeString)
          .filter(Boolean),
      ),
    );
    const type = input?.type || createBrandType;

    if (!cleanDisplayName || !primaryDomain) return;

    setCreatingBrand(true);
    try {
      const brandId = slugifyBrandName(cleanDisplayName || primaryDomain);
      const brandRef = doc(
        db,
        "businesses",
        user.uid,
        "TrackedBrands",
        brandId,
      );

      await setDoc(
        brandRef,
        {
          id: brandId,
          type,
          displayName: cleanDisplayName,
          domain: primaryDomain,
          domains,
          aliases: inputAliases,
          trackedNames,
          logoUrl: input?.logoUrl || null,
          active: true,
          archived: false,
          deleted: false,
          mentions: input?.mentions || 0,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );

      setCreateOpen(false);
    } catch (error) {
      console.error("Failed to create tracked brand:", error);
      console.error("Could not create brand. Please try again.");
    } finally {
      setCreatingBrand(false);
    }
  }


  return (
    <>
      <div className="flex h-full min-h-0 bg-[#F7F7F7] text-[#181925]">
      <div
        className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-[18px] bg-white shadow-[0px_1px_4px_0px_rgba(20,20,20,0.15)]"
        style={{
          fontFamily: '"OpenRunde","Inter",ui-sans-serif,system-ui,sans-serif',
          letterSpacing: "-0.02em",
        }}
      >
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-[18px] bg-white shadow-[0px_1px_4px_0px_rgba(20,20,20,0.15)]">
          <div className="flex h-12 shrink-0 items-center justify-between border-b border-black/[0.06] px-5">
            <div className="min-w-0">
              <h1 className="truncate text-[18px] font-semibold tracking-[-0.02em] text-[#191919]">
                Tracked Brands
              </h1>
            </div>

            <div className="flex items-center gap-2">
              <span className="hidden truncate text-[12px] font-medium tracking-[-0.01em] text-black/38 lg:block">
                {trackedUsageLabel}
              </span>

              <button
                type="button"
                onClick={() => openCreateModal("competitor")}
                className="inline-flex h-8 items-center gap-2 rounded-[8px] bg-[#8677FF] px-3 text-[13px] font-medium tracking-[-0.01em] text-white shadow-[0_1px_1px_rgba(0,0,0,0.02)] transition hover:bg-[#7869F3] active:scale-[0.99]"
              >
                <Plus size={14} strokeWidth={1.8} />
                Add brand
              </button>
            </div>
          </div>

          <div data-page-scroll className="min-h-0 flex-1 overflow-auto">
            <div className="px-6 pt-5">
              <p className="text-[13px] font-medium tracking-[-0.01em] text-black/42">
                Add your brand, competitors, or any company you want Bantico to monitor across Reddit conversations.
              </p>
            </div>

            <main className="w-full px-6 pb-8 pt-5">
              {suggestedBrands.length > 0 ? (
                <section className="mb-7">
                  <div className="mb-3 flex h-9 items-center gap-5 border-b border-black/[0.06]">
                    <div className="relative flex h-full items-center gap-2 after:absolute after:bottom-[-1px] after:left-0 after:h-px after:w-full after:bg-[#181925]">
                      <h2 className="text-sm font-medium text-[#181925]">
                        Suggested to track
                      </h2>
                      <span className="text-sm text-[#999999]">
                        {suggestedBrands.length}+
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-4 gap-3">
                    {suggestedBrands.slice(0, 4).map((brand) => (
                      <SuggestedBrandCard
                        key={brand.id}
                        brand={brand}
                        onTrack={(nextBrand) =>
                          void saveTrackedBrand(nextBrand)
                        }
                      />
                    ))}
                  </div>
                </section>
              ) : null}

              <section>
                <div className="mb-3 flex h-9 items-center gap-5 border-b border-black/[0.06]">
                  <div className="relative flex h-full items-center gap-2 after:absolute after:bottom-[-1px] after:left-0 after:h-px after:w-full after:bg-[#181925]">
                    <h2 className="text-sm font-medium text-[#181925]">
                      Tracked brands
                    </h2>
                    <span className="text-sm text-[#999999]">
                      {trackedBrands.length}
                    </span>
                  </div>
                </div>

                {loading ? (
                  <div className="grid grid-cols-4 gap-3">
                    <div className="h-[196px] rounded-2xl bg-[#F5F5F5]" />
                    <div className="h-[196px] rounded-2xl bg-[#F5F5F5]" />
                    <div className="h-[196px] rounded-2xl bg-[#F5F5F5]" />
                    <div className="h-[196px] rounded-2xl bg-[#F5F5F5]" />
                  </div>
                ) : trackedBrands.length > 0 ? (
                  <div className="grid grid-cols-4 gap-3">
                    {trackedBrands.map((brand) => (
                      <TrackedBrandCard
                        key={brand.id}
                        brand={brand}
                        ownBrandMentions={ownBrandMentions}
                        ownerUidForReads={user?.uid || ""}
                      />
                    ))}
                  </div>
                ) : (
                  <div className="flex min-h-[360px] w-full items-center justify-center">
                    <div className="flex w-full max-w-sm flex-col items-center justify-center rounded-2xl bg-black/[0.03] px-6 py-10 text-center">
                      <Trophy
                        className="h-9 w-9 text-[#8677FF]"
                        strokeWidth={1.7}
                      />

                      <h2 className="mt-4 text-lg font-medium text-[#181925]">
                        No brands tracked yet
                      </h2>

                      <p className="mt-1 text-sm text-[#666666]">
                        Add your brand, competitors, or other companies so Bantico can
                        find and organize their mentions across Reddit.
                      </p>

                      <button
                        type="button"
                        onClick={() => openCreateModal("own_brand")}
                        className="mt-5 flex h-9 cursor-pointer items-center justify-center gap-2 rounded-full bg-[#8677FF] px-4 text-sm font-medium text-white transition-all hover:bg-[#7869F3] active:scale-[0.99]"
                      >
                        <Plus size={14} strokeWidth={1.5} />
                        Add brand
                      </button>
                    </div>
                  </div>
                )}
              </section>
            </main>
          </div>
        </div>
      </div>
        </div>
      <CreateTrackedBrandModal
        open={createOpen}
        initialType={createBrandType}
        creatingBrand={creatingBrand}
        onClose={closeCreateModal}
        onCreate={(nextBrand) => void saveTrackedBrand(nextBrand)}
      />
    </>
  );
}