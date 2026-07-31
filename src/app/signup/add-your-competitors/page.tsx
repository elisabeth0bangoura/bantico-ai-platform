"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { getAuth, onAuthStateChanged, User } from "firebase/auth";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  serverTimestamp,
  writeBatch,
} from "firebase/firestore";
import { Check, Plus } from "lucide-react";
import { app } from "../../../lib/firebaseClient";

type Competitor = {
  id: string;
  name: string;
  domain: string;
  website: string;
  description: string;
  iconUrl: string;
  selected?: boolean;
  rank?: number;
};

type ProductOfferingCurrent = {
  name?: string;
  type?: string;
  description?: string;
  url?: string;
};

const GENERATE_COMPETITORS_URL =
  "https://generatecompetitors-snzoakuexq-ey.a.run.app";

const GENERATE_KEYWORD_OPPORTUNITIES_URL =
  "https://generatekeywordopportunitieshttp-snzoakuexq-ey.a.run.app";

const MAX_SELECTED_COMPETITORS = 10;

function normalizeDomain(value: string) {
  const raw = (value || "").trim().toLowerCase();
  if (!raw) return "";

  try {
    const withProtocol =
      raw.startsWith("http://") || raw.startsWith("https://")
        ? raw
        : `https://${raw}`;
    const url = new URL(withProtocol);
    return url.hostname.replace(/^www\./, "");
  } catch {
    return raw
      .replace(/^https?:\/\//, "")
      .replace(/^www\./, "")
      .split("/")[0]
      .trim();
  }
}

function buildBrandfetchIconUrl(domain: string) {
  const clean = normalizeDomain(domain);
  return clean
    ? `https://cdn.brandfetch.io/domain/${clean}/w/400/h/400/icon?c=1idHhyM4UatCQKFblcg`
    : "";
}

function mapCompetitor(
  id: string,
  data: Record<string, any>,
  index: number
): Competitor {
  const domain = normalizeDomain(data.domain || data.website || "");
  return {
    id,
    name: String(data.name || domain || "Unknown"),
    domain,
    website: String(data.website || (domain ? `https://${domain}` : "")),
    description: String(data.description || ""),
    iconUrl: String(data.iconUrl || buildBrandfetchIconUrl(domain)),
    selected: data.selected !== false,
    rank: typeof data.rank === "number" ? data.rank : index + 1,
  };
}

function buildCompetitorId(domain: string) {
  return `competitor-${normalizeDomain(domain).replace(/[^a-z0-9.-]+/g, "-")}`;
}

function buildManualCompetitor(urlOrDomain: string, rank = 0): Competitor | null {
  const domain = normalizeDomain(urlOrDomain);
  if (!domain) return null;

  return {
    id: buildCompetitorId(domain),
    name: domain,
    domain,
    website: `https://${domain}`,
    description: "Manually added competitor",
    iconUrl: buildBrandfetchIconUrl(domain),
    selected: true,
    rank,
  };
}

function mergeCompetitors(
  existing: Competitor[],
  incoming: Competitor[]
): Competitor[] {
  const merged: Competitor[] = [];
  const seen = new Set<string>();

  [...existing, ...incoming].forEach((item, index) => {
    const domain = normalizeDomain(item.domain || item.website || item.id);
    if (!domain || seen.has(domain)) return;

    seen.add(domain);

    merged.push({
      ...item,
      domain,
      website: item.website || `https://${domain}`,
      iconUrl: item.iconUrl || buildBrandfetchIconUrl(domain),
      rank: typeof item.rank === "number" ? item.rank : index + 1,
    });
  });

  return merged;
}

function getInitialSelectedIds(items: Competitor[]) {
  const selected = items
    .filter((item) => item.selected !== false)
    .map((item) => item.id);

  if (selected.length > 0) {
    return selected.slice(0, MAX_SELECTED_COMPETITORS);
  }

  return items.slice(0, MAX_SELECTED_COMPETITORS).map((item) => item.id);
}

export default function AddYourCompetitorsPage() {
  const router = useRouter();

  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [competitors, setCompetitors] = useState<Competitor[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const [manualCompetitorUrl, setManualCompetitorUrl] = useState("");
  const [loadingCompetitors, setLoadingCompetitors] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedCount = selectedIds.length;

  useEffect(() => {
    const auth = getAuth(app);

    const unsub = onAuthStateChanged(auth, async (u) => {
      setUser(u);
      setAuthReady(true);

      if (!u) {
        router.replace("/signup");
        return;
      }

      await loadOrGenerateCompetitors(u);
    });

    return () => unsub();
  }, [router]);

  const sortedCompetitors = useMemo(() => {
    return [...competitors].sort((a, b) => (a.rank ?? 999) - (b.rank ?? 999));
  }, [competitors]);

  function toggleSelected(id: string) {
    setError(null);

    setSelectedIds((prev) => {
      if (prev.includes(id)) {
        return prev.filter((x) => x !== id);
      }

      if (prev.length >= MAX_SELECTED_COMPETITORS) {
        setError(`You can select up to ${MAX_SELECTED_COMPETITORS} competitors.`);
        return prev;
      }

      return [...prev, id];
    });
  }

  async function loadProductOfferingCurrent(
    currentUser: User
  ): Promise<ProductOfferingCurrent | null> {
    const db = getFirestore(app);
    const snap = await getDoc(
      doc(db, "businesses", currentUser.uid, "ProductOffering", "current")
    );

    if (!snap.exists()) return null;
    return (snap.data() || {}) as ProductOfferingCurrent;
  }

  async function loadOrGenerateCompetitors(currentUser: User) {
    setError(null);
    setLoadingCompetitors(true);

    try {
      const db = getFirestore(app);
      const snap = await getDocs(
        collection(db, "businesses", currentUser.uid, "Competitors")
      );

      const existing = snap.docs
        .map((d, index) => mapCompetitor(d.id, d.data() || {}, index))
        .sort((a, b) => (a.rank ?? 999) - (b.rank ?? 999));

      if (existing.length >= 10) {
        setCompetitors(existing);
        setSelectedIds(getInitialSelectedIds(existing));
        setLoadingCompetitors(false);
        return;
      }

      await generateCompetitors(currentUser, existing);
    } catch (err) {
      console.error(err);
      setError("Failed to load competitors. Please try again.");
      setLoadingCompetitors(false);
    }
  }

  async function generateCompetitors(
    currentUser: User,
    existingCompetitors: Competitor[] = []
  ) {
    const offering = await loadProductOfferingCurrent(currentUser);

    if (!offering?.description?.trim()) {
      throw new Error("Missing ProductOffering/current description.");
    }

    const token = await currentUser.getIdToken();

    const res = await fetch(GENERATE_COMPETITORS_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        forceRefresh: false,
        brandName: offering.name || "",
        businessName: offering.name || "",
        description: offering.description || "",
        website: offering.url || "",
        offerings: [
          {
            name: offering.name || "",
            type: offering.type || "",
            description: offering.description || "",
            url: offering.url || "",
          },
        ],
      }),
    });

    const data = await res.json().catch(() => ({}));

    if (!res.ok) {
      throw new Error(data?.error || "Failed to generate competitors.");
    }

    const generatedCompetitors: Competitor[] = Array.isArray(data.competitors)
      ? data.competitors.map((item: any, index: number) =>
          mapCompetitor(
            item.id || item.domain || `competitor_${index + 1}`,
            item,
            index + 1
          )
        )
      : [];

    if (!generatedCompetitors.length && !existingCompetitors.length) {
      throw new Error("No competitors were generated.");
    }

    const merged = mergeCompetitors(existingCompetitors, generatedCompetitors);

    setCompetitors(merged);
    setSelectedIds(getInitialSelectedIds(merged));
    setLoadingCompetitors(false);
  }

  async function generateKeywordOpportunities(currentUser: User) {
    const token = await currentUser.getIdToken();

    const res = await fetch(GENERATE_KEYWORD_OPPORTUNITIES_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        maxCompetitors: MAX_SELECTED_COMPETITORS,
        maxQueriesPerCompetitor: 5,
        gl: "de",
        hl: "en",
        num: 10,
      }),
    });

    const data = await res.json().catch(() => ({}));

    if (!res.ok) {
      throw new Error(data?.error || "Failed to generate keyword opportunities.");
    }

    if (data?.ok !== true) {
      throw new Error(data?.error || "Keyword opportunities generation failed.");
    }

    return data;
  }

  function addManualCompetitor() {
    setError(null);

    const domain = normalizeDomain(manualCompetitorUrl);

    if (!domain) {
      setError("Please enter a valid competitor URL.");
      return;
    }

    const alreadyExists = competitors.some(
      (item) => normalizeDomain(item.domain || item.website) === domain
    );

    if (alreadyExists) {
      setError("That competitor is already added.");
      return;
    }

    const nextItem = buildManualCompetitor(domain, 0);
    if (!nextItem) {
      setError("Please enter a valid competitor URL.");
      return;
    }

    setCompetitors((prev) => {
      const bumped = prev.map((item) => ({
        ...item,
        rank: (item.rank ?? 0) + 1,
      }));
      return [nextItem, ...bumped];
    });

    setSelectedIds((prev) => {
      if (prev.includes(nextItem.id)) return prev;
      if (prev.length >= MAX_SELECTED_COMPETITORS) return prev;
      return [nextItem.id, ...prev];
    });

    if (selectedIds.length >= MAX_SELECTED_COMPETITORS) {
      setError(`You can select up to ${MAX_SELECTED_COMPETITORS} competitors.`);
    }

    setManualCompetitorUrl("");
  }

  async function onContinue() {
    if (!user) return;

    setError(null);

    if (!competitors.length) {
      setError("No competitors available yet.");
      return;
    }

    if (!selectedIds.length) {
      setError("Please keep at least one competitor selected.");
      return;
    }

    setSaving(true);

    try {
      const db = getFirestore(app);
      const batch = writeBatch(db);

      sortedCompetitors.forEach((item, index) => {
        const ref = doc(db, "businesses", user.uid, "Competitors", item.id);

        batch.set(
          ref,
          {
            name: item.name,
            domain: item.domain,
            website: item.website,
            description: item.description,
            iconUrl: item.iconUrl || buildBrandfetchIconUrl(item.domain),
            selected: selectedIds.includes(item.id),
            rank: index + 1,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      });

      await batch.commit();

      await generateKeywordOpportunities(user);

      router.push("/signup/connect-google-search-console");
    } catch (err: any) {
      console.error(err);
      setError(err?.message || "Failed to save competitors. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  function renderLoadingCards() {
    return Array.from({ length: 10 }).map((_, index) => (
      <div
        key={index}
        className="flex h-[72px] animate-pulse items-center gap-3 rounded-[12px] border border-[#ececef] bg-white px-3"
      >
        <div className="h-9 w-9 rounded-full bg-[#f0f0f0]" />
        <div className="min-w-0 flex-1">
          <div className="h-3.5 w-[55%] rounded-full bg-[#f0f0f0]" />
          <div className="mt-2 h-3 w-[75%] rounded-full bg-[#f5f5f5]" />
        </div>
      </div>
    ));
  }

  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-white">
        <div className="h-6 w-6 animate-spin rounded-full border-2 border-zinc-200 border-t-zinc-500" />
      </div>
    );
  }

  return (
    <>
      <style jsx global>{`
        .hide-scrollbar {
          -ms-overflow-style: none;
          scrollbar-width: none;
        }
        .hide-scrollbar::-webkit-scrollbar {
          display: none;
          width: 0;
          height: 0;
        }
      `}</style>

      <div className="min-h-screen flex flex-col">
        <div className="mx-auto flex w-full max-w-6xl items-center justify-between px-8 pt-8">
          <img src="/Logo_SendHug.svg" className="h-7 w-7" alt="bantico" />

          <div className="flex items-center gap-2">
            <span className="h-1.5 w-8 rounded-full bg-brand" />
            <span className="h-1.5 w-8 rounded-full bg-brand" />
            <span className="h-1.5 w-8 rounded-full bg-brand" />
            <span className="h-1.5 w-8 rounded-full bg-brand" />
            <span className="h-1.5 w-2 rounded-full bg-zinc-200" />
          </div>

          <div className="flex h-8 w-8 items-center justify-center rounded-full bg-zinc-200 text-xs font-semibold text-zinc-500">
            {user?.email?.[0]?.toUpperCase() ?? "E"}
          </div>
        </div>

        <div className="fixed inset-0 z-40 bg-black/10 backdrop-blur-xs" />

        <main className="mx-auto z-90 flex w-full max-w-6xl flex-1 items-center justify-center px-6 py-8">
          <div className="flex h-[760px] max-h-[calc(100vh-90px)] w-full max-w-[540px] flex-col rounded-[24px] bg-white px-5 pb-5 pt-6 shadow-[0_4px_24px_rgba(0,0,0,0.08)]">
            <div className="hide-scrollbar min-h-0 flex-1 overflow-y-auto">
              <div className="text-center">
                <p className="mb-3 inline-flex rounded-full bg-[#F7F7F7] px-3 py-1 text-[12px] font-medium text-[#9a9a9a]">
                  Competitors
                </p>
                <h1 className="text-[17px] font-semibold tracking-[-0.2px] text-[#151515]">
                  Add your competitors
                </h1>
                <p className="mx-auto mt-3 max-w-[320px] text-[13px] leading-[1.45] text-[#777]">
                  We use AI to find your 10 most relevant competitors. You can also add
                  your own competitor links manually.
                </p>
              </div>

              <div className="mt-8 flex flex-col bg-white p-3">
                <div>
                  <p className="mb-1.5 text-[12px] font-medium text-[#3b3b3f]">
                    Add competitor manually
                  </p>

                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={manualCompetitorUrl}
                      onChange={(e) => setManualCompetitorUrl(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          addManualCompetitor();
                        }
                      }}
                      placeholder="Enter competitor URL..."
                      className="box-border h-10 flex-1 appearance-none rounded-[12px] bg-[#F5F5F5] px-3 text-[13px] text-[#4a4a4a] outline-none placeholder:text-[#adadad] transition focus:border-brand focus:bg-[#F5F5F5]"
                    />

                    <button
                      type="button"
                      onClick={addManualCompetitor}
                      className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-[12px] bg-[#fff] px-3 text-[13px] font-medium text-[#666] shadow-sm transition hover:text-[#909090]"
                    >
                      <Plus size={14} strokeWidth={2.4} />
                      Add
                    </button>
                  </div>

                  <p className="mt-2 text-[11px] leading-[1.45] text-[#c3c3c3]">
                    Example: semrush.com or www.semrush.com
                  </p>
                </div>

                <div className="mt-8 flex flex-col">
                  <div className="mb-2 flex items-center justify-between">
                    <p className="text-[12px] font-medium text-[#3b3b3f]">
                      AI-picked competitors
                    </p>

                    {!loadingCompetitors && competitors.length > 0 ? (
                      <p className="text-[11px] text-[#9a9a9a]">
                        {selectedCount}/{MAX_SELECTED_COMPETITORS} selected
                      </p>
                    ) : null}
                  </div>

                  {loadingCompetitors ? (
                    <>
                      <div className="mb-3 flex items-center gap-2 text-[12px] text-[#8a8a8f]">
                        <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-[#e9e9ec] border-t-[#7a7a7f]" />
                        AI is finding your competitors…
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        {renderLoadingCards()}
                      </div>
                    </>
                  ) : (
                    <div className="grid grid-cols-2 gap-2">
                      {sortedCompetitors.map((competitor) => {
                        const isSelected = selectedIds.includes(competitor.id);

                        return (
                          <button
                            key={competitor.id}
                            type="button"
                            onClick={() => toggleSelected(competitor.id)}
                            className={`group flex min-h-[72px] items-center gap-3 rounded-[12px] border px-3 py-3 text-left transition ${
                              isSelected
                                ? "border-brand bg-[#fff]"
                                : "border-[#ececef] bg-white hover:border-[#d8d8de]"
                            }`}
                          >
                            <div className="relative h-9 w-9 shrink-0 overflow-hidden rounded-full border border-[#efeff2] bg-[#f7f7f7]">
                              {competitor.iconUrl ? (
                                <img
                                  src={competitor.iconUrl}
                                  alt={competitor.name}
                                  className="h-full w-full object-cover"
                                  onError={(e) => {
                                    (e.currentTarget as HTMLImageElement).style.display =
                                      "none";
                                  }}
                                />
                              ) : null}

                              <div className="absolute inset-0 flex items-center justify-center text-[11px] font-semibold text-[#6b6b72]">
                                {competitor.name.slice(0, 1).toUpperCase()}
                              </div>
                            </div>

                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2">
                                <span className="truncate text-[13px] font-semibold text-[#232326]">
                                  {competitor.domain || competitor.name}
                                </span>
                              </div>

                              <p className="mt-0.5 line-clamp-2 text-[11px] leading-[1.35] text-[#8a8a8f]">
                                {competitor.description}
                              </p>
                            </div>

                            <div
                              className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition ${
                                isSelected
                                  ? "border-[#F6F6F6] bg-brand text-white"
                                  : "border-[#d9d9de] bg-white text-transparent"
                              }`}
                            >
                              <Check size={12} strokeWidth={2.8} />
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="shrink-0">
              {error && (
                <p className="mt-3 text-center text-[12px] text-red-500">{error}</p>
              )}

              <button
                type="button"
                onClick={onContinue}
                disabled={saving || loadingCompetitors || !competitors.length}
                className="mt-5 h-10 w-full rounded-full bg-brand text-[14px] font-medium text-white transition hover:enabled:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {saving ? (
                  <span className="flex items-center justify-center gap-2">
                    <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/30 border-t-white" />
                    Saving…
                  </span>
                ) : (
                  "Continue"
                )}
              </button>
            </div>
          </div>
        </main>

        <div className="mt-auto pb-10">
          <div className="flex items-center justify-center gap-8 text-[12px] text-zinc-400">
            <Link href="#" className="transition-colors hover:text-zinc-600">
              Terms
            </Link>
            <Link href="#" className="transition-colors hover:text-zinc-600">
              Privacy
            </Link>
          </div>
        </div>
      </div>
    </>
  );
}