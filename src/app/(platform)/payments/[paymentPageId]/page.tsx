"use client";

import React, { useEffect, useMemo, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { onAuthStateChanged, type User } from "firebase/auth";
import {
  ArrowLeft,
  Check,
  CreditCard,
  ExternalLink,
  Link as LinkIcon,
  Loader2,
  Plus,
  Save,
  Trash2,
} from "lucide-react";
import {
  collection,
  doc,
  getDocs,
  onSnapshot,
  serverTimestamp,
  setDoc,
} from "firebase/firestore";

import { auth, db } from "@/lib/firebaseClient";
import { useBanticoScope } from "@/app/(platform)/BanticoScopeProvider";

type FirestoreTimestampLike = {
  toDate?: () => Date;
  seconds?: number;
  nanoseconds?: number;
};

type ExtraLink = {
  id: string;
  label: string;
  url: string;
};

type PaymentPageState = {
  paymentPageId: string;
  slug: string;

  clientId: string;
  workId: string;
  clientName: string;
  companyName: string;
  serviceName: string;

  amountCents: number;
  currency: string;
  interval: string;
  priceLabel: string;

  publicUrl: string;
  paymentLinkUrl: string;
  stripePaymentLinkUrl: string;
  paymentStatus: string;
  status: string;

  pageTitle: string;
  pageDescription: string;
  note: string;
  buttonLabel: string;

  themeId: string;
  backgroundStyle: string;
  accentColor: string;
  profileImageUrl: string;
  logoUrl: string;

  links: ExtraLink[];

  createdAt?: FirestoreTimestampLike | Date | string | number | null;
  updatedAt?: FirestoreTimestampLike | Date | string | number | null;
};

const BRAND = "#4F3BF4";

const THEMES = [
  {
    id: "bantico_glow",
    name: "Bantico Glow",
    preview: "linear-gradient(160deg,#111827 0%,#4F3BF4 55%,#4B8AAE 100%)",
    background:
      "radial-gradient(circle at 50% 0%, rgba(255,255,255,0.18), transparent 28%), linear-gradient(160deg,#111827 0%,#4F3BF4 55%,#4B8AAE 100%)",
    accent: "#FFFFFF",
    text: "#FFFFFF",
    muted: "rgba(255,255,255,0.72)",
    buttonBg: "rgba(255,255,255,0.14)",
    buttonText: "#FFFFFF",
    border: "rgba(255,255,255,0.28)",
    avatarBg: "rgba(255,255,255,0.16)",
  },
  {
    id: "dark_minimal",
    name: "Dark Minimal",
    preview: "linear-gradient(180deg,#030303 0%,#111111 100%)",
    background: "linear-gradient(180deg,#030303 0%,#111111 100%)",
    accent: "#FFFFFF",
    text: "#FFFFFF",
    muted: "rgba(255,255,255,0.62)",
    buttonBg: "#151515",
    buttonText: "#FFFFFF",
    border: "rgba(255,255,255,0.12)",
    avatarBg: "rgba(255,255,255,0.10)",
  },
  {
    id: "soft_cream",
    name: "Soft Cream",
    preview: "linear-gradient(180deg,#F8F2E7 0%,#E9D8BE 100%)",
    background: "linear-gradient(180deg,#F8F2E7 0%,#E9D8BE 100%)",
    accent: "#9B2C2C",
    text: "#7F1D1D",
    muted: "rgba(127,29,29,0.62)",
    buttonBg: "rgba(255,255,255,0.52)",
    buttonText: "#7F1D1D",
    border: "rgba(127,29,29,0.22)",
    avatarBg: "rgba(255,255,255,0.42)",
  },
  {
    id: "clean_light",
    name: "Clean Light",
    preview: "linear-gradient(180deg,#FFFFFF 0%,#F3F4F6 100%)",
    background: "linear-gradient(180deg,#FFFFFF 0%,#FFFFFF 100%)",
    accent: BRAND,
    text: "#181925",
    muted: "#666666",
    buttonBg: "#F7F7F7",
    buttonText: "#181925",
    border: "rgba(0,0,0,0.08)",
    avatarBg: "#F5F5F5",
  },
  {
    id: "deep_green",
    name: "Deep Green",
    preview: "linear-gradient(180deg,#052E24 0%,#0F3B32 60%,#DFF5E1 100%)",
    background:
      "linear-gradient(180deg,#052E24 0%,#0F3B32 58%,#DFF5E1 100%)",
    accent: "#DFF5E1",
    text: "#FFFFFF",
    muted: "rgba(255,255,255,0.68)",
    buttonBg: "rgba(223,245,225,0.85)",
    buttonText: "#052E24",
    border: "rgba(223,245,225,0.25)",
    avatarBg: "rgba(255,255,255,0.16)",
  },
];

function safeString(value: unknown) {
  const raw = String(value ?? "").trim();

  if (
    !raw ||
    raw === "null" ||
    raw === "undefined" ||
    raw === "false" ||
    raw === "[object Object]"
  ) {
    return "";
  }

  return raw;
}

function cleanId(value: unknown) {
  if (Array.isArray(value)) return cleanId(value[0]);

  const raw = safeString(value);

  if (!raw || raw === "." || raw === ".." || raw === "/") return "";

  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function parseMoneyToCents(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return Math.round(value * 100);
  }

  const raw = safeString(value);
  if (!raw) return 0;

  let numeric = raw.replace(/[^\d.,]/g, "").trim();
  if (!numeric) return 0;

  const lastComma = numeric.lastIndexOf(",");
  const lastDot = numeric.lastIndexOf(".");

  if (lastComma >= 0 && lastDot >= 0) {
    if (lastComma > lastDot) {
      numeric = numeric.replace(/\./g, "").replace(",", ".");
    } else {
      numeric = numeric.replace(/,/g, "");
    }
  } else if (lastComma >= 0) {
    const decimals = numeric.length - lastComma - 1;
    numeric =
      decimals === 3 ? numeric.replace(/,/g, "") : numeric.replace(",", ".");
  } else if (lastDot >= 0) {
    const decimals = numeric.length - lastDot - 1;
    if (decimals === 3) numeric = numeric.replace(/\./g, "");
  }

  const amount = Number(numeric);
  if (!Number.isFinite(amount) || amount <= 0) return 0;

  return Math.round(amount * 100);
}

function formatMoney(amountCents: number, currency = "usd", interval = "month") {
  if (!Number.isFinite(amountCents) || amountCents <= 0) return "—";

  let label = "";

  try {
    label = new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: String(currency || "usd").toUpperCase(),
      maximumFractionDigits: amountCents % 100 === 0 ? 0 : 2,
    }).format(amountCents / 100);
  } catch {
    label = `$${Math.round(amountCents / 100).toLocaleString("en-US")}`;
  }

  const cleanInterval = safeString(interval).toLowerCase();

  if (cleanInterval === "month" || cleanInterval === "monthly") {
    return `${label}/mo`;
  }

  if (cleanInterval === "year" || cleanInterval === "yearly") {
    return `${label}/yr`;
  }

  if (cleanInterval === "project" || cleanInterval === "one_time") {
    return `${label}/project`;
  }

  return label;
}

function getCleanPriceLabel(
  amountCents: number,
  currency = "usd",
  interval = "month",
  rawPriceLabel?: unknown,
) {
  if (Number(amountCents) > 0) {
    return formatMoney(amountCents, currency, interval);
  }

  const raw = safeString(rawPriceLabel);

  if (raw && raw !== "0" && raw !== "$0" && raw !== "$0/mo") {
    return raw;
  }

  return formatMoney(amountCents, currency, interval);
}

function getTheme(themeId: string) {
  return THEMES.find((theme) => theme.id === themeId) || THEMES[3];
}

function makeDefaultPaymentPage(
  paymentPageId: string,
  data: Record<string, unknown> = {},
): PaymentPageState {
  const amountCents =
    Number(data.amountCents || data.paymentAmountCents || 0) ||
    parseMoneyToCents(data.priceLabel || data.paymentPriceLabel);

  const serviceName =
    safeString(data.serviceName || data.activeWork || data.workName) ||
    "Client work";

  const clientName =
    safeString(data.clientName || data.name || data.companyName) || "Client";

  const slug =
    safeString(data.slug || data.linkSlug || data.paymentPageId) ||
    paymentPageId;

  const currency = safeString(data.currency || data.paymentCurrency) || "usd";
  const interval = safeString(data.interval || data.paymentInterval) || "month";
  const themeId = safeString(data.themeId) || "clean_light";
  const theme = getTheme(themeId);

  return {
    paymentPageId,
    slug,

    clientId: cleanId(data.clientId),
    workId: cleanId(data.workId || data.clientWorkId),
    clientName,
    companyName: safeString(data.companyName || data.company),
    serviceName,

    amountCents,
    currency,
    interval,
    priceLabel: getCleanPriceLabel(
      amountCents,
      currency,
      interval,
      data.priceLabel || data.paymentPriceLabel,
    ),

    publicUrl: safeString(
      data.publicUrl || data.paymentPublicUrl || data.paymentLinkUrl,
    ),
    paymentLinkUrl: safeString(data.paymentLinkUrl || data.publicUrl),
    stripePaymentLinkUrl: safeString(data.stripePaymentLinkUrl),
    paymentStatus: safeString(data.paymentStatus) || "draft",
    status: safeString(data.status) || "draft",

    pageTitle: safeString(data.pageTitle) || serviceName,
    pageDescription:
      safeString(data.pageDescription) ||
      safeString(data.note) ||
      "Review the details and pay securely to start the project.",
    note: safeString(data.note) || "We’ll start once payment is received.",
    buttonLabel: safeString(data.buttonLabel) || "Pay now",

    themeId,
    backgroundStyle: safeString(data.backgroundStyle) || theme.background,
    accentColor: safeString(data.accentColor) || theme.accent || BRAND,
    profileImageUrl: safeString(data.profileImageUrl),
    logoUrl: safeString(data.logoUrl),

    links: Array.isArray(data.links)
      ? data.links
          .map((item, index) => {
            const record = item as Record<string, unknown>;

            return {
              id: safeString(record.id) || `link_${index + 1}`,
              label: safeString(record.label) || "Extra link",
              url: safeString(record.url),
            };
          })
          .filter((item) => item.label || item.url)
      : [],

    createdAt: (data.createdAt ?? null) as any,
    updatedAt: (data.updatedAt ?? null) as any,
  };
}

function inputClassName() {
  return "h-10 w-full rounded-[14px] border border-black/[0.08] bg-white px-3 text-[14px] text-[#181925] outline-none transition placeholder:text-[#B3B3B3] focus:border-[#4F3BF4] focus:ring-1 focus:ring-[#4F3BF4]";
}

function textareaClassName() {
  return "min-h-[90px] w-full resize-none rounded-[14px] border border-black/[0.08] bg-white px-3 py-2.5 text-[14px] leading-relaxed text-[#181925] outline-none transition placeholder:text-[#B3B3B3] focus:border-[#4F3BF4] focus:ring-1 focus:ring-[#4F3BF4]";
}

export default function PaymentPageEditor() {
  const params = useParams();
  const searchParams = useSearchParams();
  const router = useRouter();
  const scope = useBanticoScope();

  const paymentPageId = cleanId(params?.paymentPageId);

  const ownerUidForReads =
    cleanId(searchParams.get("ownerUidForReads")) ||
    cleanId(searchParams.get("ownerUid")) ||
    cleanId(searchParams.get("businessId")) ||
    cleanId((scope as any)?.ownerUidForReads) ||
    cleanId((scope as any)?.ownerUid) ||
    cleanId((scope as any)?.businessId);

  const projectId =
    cleanId(searchParams.get("projectIdForReads")) ||
    cleanId(searchParams.get("projectId")) ||
    cleanId((scope as any)?.projectIdForReads) ||
    cleanId((scope as any)?.projectId);

  const [user, setUser] = useState<User | null>(null);
  const [page, setPage] = useState<PaymentPageState | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");

  const selectedTheme = useMemo(() => {
    return getTheme(page?.themeId || "clean_light");
  }, [page?.themeId]);

  const publicClientUrl = useMemo(() => {
    if (!page) return "";

    if (page.publicUrl) return page.publicUrl;

    if (typeof window !== "undefined") {
      return `${window.location.origin}/pay/${encodeURIComponent(
        page.slug || page.paymentPageId,
      )}`;
    }

    return `/pay/${page.slug || page.paymentPageId}`;
  }, [page]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
    });

    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (!paymentPageId || !ownerUidForReads || !projectId) {
      setLoaded(true);
      return;
    }

    setLoaded(false);
    setError("");

    const paymentPageRef = doc(
      db,
      "businesses",
      ownerUidForReads,
      "Projects",
      projectId,
      "PaymentPages",
      paymentPageId,
    );

    const unsubscribe = onSnapshot(
      paymentPageRef,
      async (snapshot) => {
        if (snapshot.exists()) {
          setPage(
            makeDefaultPaymentPage(paymentPageId, {
              ...snapshot.data(),
              paymentPageId,
            }),
          );
          setLoaded(true);
          return;
        }

        try {
          const clientWorksRef = collection(
            db,
            "businesses",
            ownerUidForReads,
            "Projects",
            projectId,
            "ClientWorks",
          );

          const clientWorksSnap = await getDocs(clientWorksRef);

          const matchingWork = clientWorksSnap.docs.find((workDoc) => {
            const data = workDoc.data() as Record<string, unknown>;
            const clientId = cleanId(data.clientId);
            const workId = cleanId(data.workId || data.id || workDoc.id);

            const generatedDraftId = `draft_${clientId}_${workId}`
              .toLowerCase()
              .replace(/[^a-z0-9_-]+/g, "_")
              .replace(/^_+|_+$/g, "");

            return (
              cleanId(data.paymentPageId) === paymentPageId ||
              cleanId(data.latestPaymentPageId) === paymentPageId ||
              cleanId(generatedDraftId) === paymentPageId ||
              cleanId(workDoc.id) === paymentPageId
            );
          });

          if (matchingWork) {
            const data = matchingWork.data() as Record<string, unknown>;

            setPage(
              makeDefaultPaymentPage(paymentPageId, {
                ...data,
                paymentPageId,
                workId: cleanId(data.workId || matchingWork.id),
                slug: paymentPageId,
              }),
            );
          } else {
            setPage(makeDefaultPaymentPage(paymentPageId));
          }

          setLoaded(true);
        } catch (fallbackError) {
          console.error("Payment fallback load failed:", fallbackError);
          setPage(makeDefaultPaymentPage(paymentPageId));
          setLoaded(true);
        }
      },
      (listenError) => {
        console.error("Payment page listener failed:", listenError);
        setError("Could not load this payment page.");
        setLoaded(true);
      },
    );

    return () => unsubscribe();
  }, [ownerUidForReads, paymentPageId, projectId]);

  function updatePage(update: Partial<PaymentPageState>) {
    setSaved(false);
    setPage((current) => {
      if (!current) return current;
      return { ...current, ...update };
    });
  }

  function updateLink(id: string, update: Partial<ExtraLink>) {
    setSaved(false);
    setPage((current) => {
      if (!current) return current;

      return {
        ...current,
        links: current.links.map((link) =>
          link.id === id ? { ...link, ...update } : link,
        ),
      };
    });
  }

  function addLink() {
    setSaved(false);
    setPage((current) => {
      if (!current) return current;

      return {
        ...current,
        links: [
          ...current.links,
          {
            id: `link_${Date.now()}`,
            label: "Book kickoff call",
            url: "",
          },
        ],
      };
    });
  }

  function deleteLink(id: string) {
    setSaved(false);
    setPage((current) => {
      if (!current) return current;

      return {
        ...current,
        links: current.links.filter((link) => link.id !== id),
      };
    });
  }

  async function handleSave() {
    if (!page || !paymentPageId || !ownerUidForReads || !projectId) {
      setError("Missing workspace, project, or payment page id.");
      return;
    }

    const theme = getTheme(page.themeId || "clean_light");

    setSaving(true);
    setSaved(false);
    setError("");

    try {
      const paymentPageRef = doc(
        db,
        "businesses",
        ownerUidForReads,
        "Projects",
        projectId,
        "PaymentPages",
        paymentPageId,
      );

      await setDoc(
        paymentPageRef,
        {
          paymentPageId,
          id: paymentPageId,
          slug: page.slug || paymentPageId,

          clientId: page.clientId || "",
          workId: page.workId || "",
          clientWorkId: page.workId || "",
          clientName: page.clientName || "",
          companyName: page.companyName || "",
          serviceName: page.serviceName || "",

          amountCents: Number(page.amountCents || 0),
          currency: page.currency || "usd",
          interval: page.interval || "month",
          priceLabel: getCleanPriceLabel(
            page.amountCents,
            page.currency,
            page.interval,
            page.priceLabel,
          ),

          publicUrl: page.publicUrl || "",
          paymentLinkUrl: page.paymentLinkUrl || "",
          stripePaymentLinkUrl: page.stripePaymentLinkUrl || "",
          paymentStatus: page.paymentStatus || "draft",
          status: page.status || "draft",

          pageTitle: page.pageTitle || page.serviceName,
          pageDescription: page.pageDescription || "",
          note: page.note || "",
          buttonLabel: page.buttonLabel || "Pay now",

          themeId: page.themeId || "clean_light",
          backgroundStyle: page.backgroundStyle || theme.background,
          accentColor: page.accentColor || theme.accent || BRAND,
          profileImageUrl: page.profileImageUrl || "",
          logoUrl: page.logoUrl || "",
          links: page.links.filter((link) => link.label || link.url),

          updatedByUid: user?.uid || "",
          updatedAt: serverTimestamp(),
          createdAt: page.createdAt || serverTimestamp(),
        },
        { merge: true },
      );

      setSaved(true);

      window.setTimeout(() => {
        setSaved(false);
      }, 1400);
    } catch (saveError) {
      console.error("Could not save payment page:", saveError);
      setError("Could not save this payment page.");
    } finally {
      setSaving(false);
    }
  }

  if (!loaded) {
    return (
      <div className="flex h-full min-h-[600px] items-center justify-center rounded-[18px] border border-[#F7F7F7] bg-white shadow-[0px_1px_4px_0px_rgba(20,20,20,0.15)]">
        <Loader2 className="h-6 w-6 animate-spin text-[#999999]" />
      </div>
    );
  }

  if (!page) {
    return (
      <div className="flex h-full min-h-[600px] items-center justify-center rounded-[18px] border border-[#F7F7F7] bg-white shadow-[0px_1px_4px_0px_rgba(20,20,20,0.15)]">
        <div className="rounded-3xl bg-white p-8 text-center shadow-sm">
          <p className="text-sm text-[#666666]">Payment page not found.</p>
        </div>
      </div>
    );
  }

  const previewPrice = getCleanPriceLabel(
    page.amountCents,
    page.currency,
    page.interval,
    page.priceLabel,
  );

  const phoneBackground =
    page.backgroundStyle || selectedTheme.background || THEMES[3].background;

  return (
    <div
      className={[
        "bantico-payment-editor-shell relative h-full min-h-0 w-full overflow-hidden bg-[#F7F7F7] text-[var(--fg-3)] antialiased",
        "[-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
      ].join(" ")}
      style={
        {
          fontFamily:
            '"OpenRunde","Inter",ui-sans-serif,system-ui,sans-serif',
          letterSpacing: "-0.02em",
          ["--background" as any]: "#ffffff",
          ["--background-subtle" as any]: "#fafafa",
          ["--bg-1" as any]: "#ffffff",
          ["--bg-2" as any]: "#f5f5f5",
          ["--bg-3" as any]: "#f0f0f0",
          ["--bg-4" as any]: "#e8e8e8",
          ["--fg-1" as any]: "#b3b3b3",
          ["--fg-2" as any]: "#999999",
          ["--fg-3" as any]: "#666666",
          ["--fg-4" as any]: "#181925",
          ["--bg-a1" as any]: "rgba(0,0,0,0.03)",
          ["--bg-a2" as any]: "rgba(0,0,0,0.05)",
          ["--bg-a3" as any]: "rgba(0,0,0,0.08)",
          ["--fg-4-10" as any]: "rgba(24,25,37,0.10)",
          ["--purple-2" as any]: "#dad9fc",
          ["--purple-4" as any]: "#918df6",
        } as React.CSSProperties
      }
    >
      <style>{`
        .bantico-payment-editor-shell {
          -ms-overflow-style: none;
          scrollbar-width: none;
        }

        .bantico-payment-editor-shell::-webkit-scrollbar {
          width: 0px;
          height: 0px;
          display: none;
        }

        .bantico-payment-editor-shell .hide-scrollbar,
        .bantico-payment-editor-shell .payment-editor-scroll,
        .bantico-payment-editor-shell .payment-preview-scroll {
          -ms-overflow-style: none;
          scrollbar-width: none;
        }

        .bantico-payment-editor-shell .hide-scrollbar::-webkit-scrollbar,
        .bantico-payment-editor-shell .payment-editor-scroll::-webkit-scrollbar,
        .bantico-payment-editor-shell .payment-preview-scroll::-webkit-scrollbar {
          width: 0px;
          height: 0px;
          display: none;
        }
      `}</style>

      <div className="grid h-full min-h-0 min-w-0 grid-cols-1 gap-2 bg-[#F7F7F7] lg:grid-cols-[minmax(0,1fr)_430px]">
        <main className="flex min-w-0 flex-col overflow-hidden rounded-[18px] border border-[#F7F7F7] bg-white shadow-[0px_1px_4px_0px_rgba(20,20,20,0.15)]">
          <div className="sticky top-0 z-20 flex h-16 shrink-0 items-center justify-between border-b border-black/[0.06] bg-white/90 px-6 backdrop-blur-xl">
            <button
              type="button"
              onClick={() =>
                router.push(
                  `/payments${
                    typeof window !== "undefined"
                      ? window.location.search
                      : ""
                  }`,
                )
              }
              className="inline-flex items-center gap-2 rounded-full px-3 py-2 text-sm font-medium text-[#666666] transition hover:bg-black/[0.04] hover:text-[#181925]"
            >
              <ArrowLeft className="h-4 w-4" />
              Payments
            </button>

            <div className="flex items-center gap-2">
              {saved ? (
                <span className="inline-flex h-9 items-center gap-1 rounded-full bg-emerald-50 px-3 text-sm font-medium text-emerald-700">
                  <Check className="h-4 w-4" />
                  Saved
                </span>
              ) : null}

              <button
                type="button"
                onClick={handleSave}
                disabled={saving}
                className="inline-flex h-10 items-center gap-2 rounded-full bg-[#4F3BF4] px-4 text-sm font-medium text-white shadow-[0px_1px_1px_rgba(0,0,0,0.08)] transition hover:bg-[#4331D6] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {saving ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Save className="h-4 w-4" />
                )}
                Save
              </button>
            </div>
          </div>

          <div className="payment-editor-scroll min-h-0 flex-1 overflow-y-auto bg-white">
            <div className="mx-auto max-w-[780px] px-6 py-8">
              <div className="mb-8">
                <h1 className="text-[32px] font-semibold tracking-[-0.04em] text-[#181925]">
                  Customize payment page
                </h1>
                <p className="mt-2 max-w-xl text-[15px] leading-relaxed text-[#666666]">
                  Create a branded client page before sending the Stripe payment
                  link.
                </p>
              </div>

              {error ? (
                <div className="mb-5 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
                  {error}
                </div>
              ) : null}

              <section className="mb-5 rounded-[28px] border border-black/[0.08] bg-white p-5 shadow-[0px_1px_2px_rgba(0,0,0,0.04)]">
                <div className="mb-5 flex items-center gap-3">
                  <span className="grid h-9 w-9 place-items-center rounded-full bg-black/[0.04] text-[#666666]">
                    <CreditCard className="h-4 w-4" />
                  </span>

                  <div>
                    <h2 className="text-base font-semibold text-[#181925]">
                      Page content
                    </h2>
                    <p className="text-sm text-[#666666]">
                      What the client sees before paying.
                    </p>
                  </div>
                </div>

                <div className="grid gap-4">
                  <label className="grid gap-1.5">
                    <span className="text-sm font-medium text-[#666666]">
                      Title
                    </span>
                    <input
                      className={inputClassName()}
                      value={page.pageTitle}
                      onChange={(event) =>
                        updatePage({ pageTitle: event.target.value })
                      }
                      placeholder="LinkedIn Outreach Booking"
                    />
                  </label>

                  <label className="grid gap-1.5">
                    <span className="text-sm font-medium text-[#666666]">
                      Description
                    </span>
                    <textarea
                      className={textareaClassName()}
                      value={page.pageDescription}
                      onChange={(event) =>
                        updatePage({ pageDescription: event.target.value })
                      }
                      placeholder="Includes lead research, outreach setup, and weekly reporting."
                    />
                  </label>

                  <label className="grid gap-1.5">
                    <span className="text-sm font-medium text-[#666666]">
                      Payment button label
                    </span>
                    <input
                      className={inputClassName()}
                      value={page.buttonLabel}
                      onChange={(event) =>
                        updatePage({ buttonLabel: event.target.value })
                      }
                      placeholder="Pay now"
                    />
                  </label>

                  <label className="grid gap-1.5">
                    <span className="text-sm font-medium text-[#666666]">
                      Note after payment
                    </span>
                    <textarea
                      className={textareaClassName()}
                      value={page.note}
                      onChange={(event) =>
                        updatePage({ note: event.target.value })
                      }
                      placeholder="We’ll start once payment is received."
                    />
                  </label>
                </div>
              </section>

              <section className="mb-5 rounded-[28px] border border-black/[0.08] bg-white p-5 shadow-[0px_1px_2px_rgba(0,0,0,0.04)]">
                <div className="mb-5">
                  <h2 className="text-base font-semibold text-[#181925]">
                    Payment
                  </h2>
                  <p className="text-sm text-[#666666]">
                    You can adjust the display before creating/sending the real
                    link.
                  </p>
                </div>

                <div className="grid gap-4 sm:grid-cols-3">
                  <label className="grid gap-1.5 sm:col-span-1">
                    <span className="text-sm font-medium text-[#666666]">
                      Amount
                    </span>
                    <input
                      className={inputClassName()}
                      value={
                        page.amountCents > 0
                          ? String(Math.round(page.amountCents / 100))
                          : ""
                      }
                      onChange={(event) => {
                        const cents = parseMoneyToCents(event.target.value);
                        updatePage({
                          amountCents: cents,
                          priceLabel: formatMoney(
                            cents,
                            page.currency,
                            page.interval,
                          ),
                        });
                      }}
                      placeholder="1500"
                    />
                  </label>

                  <label className="grid gap-1.5">
                    <span className="text-sm font-medium text-[#666666]">
                      Currency
                    </span>
                    <select
                      className={inputClassName()}
                      value={page.currency}
                      onChange={(event) =>
                        updatePage({
                          currency: event.target.value,
                          priceLabel: formatMoney(
                            page.amountCents,
                            event.target.value,
                            page.interval,
                          ),
                        })
                      }
                    >
                      <option value="usd">USD</option>
                      <option value="eur">EUR</option>
                      <option value="gbp">GBP</option>
                      <option value="chf">CHF</option>
                    </select>
                  </label>

                  <label className="grid gap-1.5">
                    <span className="text-sm font-medium text-[#666666]">
                      Interval
                    </span>
                    <select
                      className={inputClassName()}
                      value={page.interval}
                      onChange={(event) =>
                        updatePage({
                          interval: event.target.value,
                          priceLabel: formatMoney(
                            page.amountCents,
                            page.currency,
                            event.target.value,
                          ),
                        })
                      }
                    >
                      <option value="month">Monthly</option>
                      <option value="project">Project</option>
                      <option value="year">Yearly</option>
                    </select>
                  </label>
                </div>
              </section>

              <section className="mb-5 rounded-[28px] border border-black/[0.08] bg-white p-5 shadow-[0px_1px_2px_rgba(0,0,0,0.04)]">
                <div className="mb-5">
                  <h2 className="text-base font-semibold text-[#181925]">
                    Theme
                  </h2>
                  <p className="text-sm text-[#666666]">
                    Pick the background your client sees on the payment page.
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                  {THEMES.map((item) => {
                    const active = page.themeId === item.id;

                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() =>
                          updatePage({
                            themeId: item.id,
                            backgroundStyle: item.background,
                            accentColor: item.accent || BRAND,
                          })
                        }
                        className={[
                          "group overflow-hidden rounded-[20px] border bg-white p-2 text-left transition",
                          active
                            ? "border-[#4F3BF4] ring-2 ring-[#4F3BF4]/20"
                            : "border-black/[0.08] hover:border-black/[0.18]",
                        ].join(" ")}
                      >
                        <div
                          className="h-24 rounded-[15px]"
                          style={{ background: item.preview }}
                        />

                        <div className="mt-2 flex items-center justify-between gap-2">
                          <span className="truncate text-xs font-medium text-[#181925]">
                            {item.name}
                          </span>

                          {active ? (
                            <span className="grid h-4 w-4 place-items-center rounded-full bg-[#4F3BF4] text-white">
                              <Check className="h-3 w-3" />
                            </span>
                          ) : null}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>

              <section className="rounded-[28px] border border-black/[0.08] bg-white p-5 shadow-[0px_1px_2px_rgba(0,0,0,0.04)]">
                <div className="mb-5 flex items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-semibold text-[#181925]">
                      Extra links
                    </h2>
                    <p className="text-sm text-[#666666]">
                      Add kickoff call, contract, website, or onboarding links.
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={addLink}
                    className="inline-flex h-9 items-center gap-2 rounded-full bg-black/[0.04] px-3 text-sm font-medium text-[#666666] transition hover:bg-black/[0.07] hover:text-[#181925]"
                  >
                    <Plus className="h-4 w-4" />
                    Add
                  </button>
                </div>

                <div className="grid gap-3">
                  {page.links.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-black/[0.10] px-4 py-6 text-center text-sm text-[#999999]">
                      No extra links yet.
                    </div>
                  ) : null}

                  {page.links.map((link) => (
                    <div
                      key={link.id}
                      className="grid gap-3 rounded-2xl border border-black/[0.08] p-3 sm:grid-cols-[1fr_1.4fr_auto]"
                    >
                      <input
                        className={inputClassName()}
                        value={link.label}
                        onChange={(event) =>
                          updateLink(link.id, { label: event.target.value })
                        }
                        placeholder="Book kickoff call"
                      />

                      <input
                        className={inputClassName()}
                        value={link.url}
                        onChange={(event) =>
                          updateLink(link.id, { url: event.target.value })
                        }
                        placeholder="https://cal.com/..."
                      />

                      <button
                        type="button"
                        onClick={() => deleteLink(link.id)}
                        className="grid h-10 w-10 place-items-center rounded-full bg-red-50 text-red-500 transition hover:bg-red-100"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            </div>
          </div>
        </main>

        <aside className="payment-preview-scroll hidden min-h-0 overflow-hidden rounded-[18px]  bg-white shadow-[0px_1px_4px_0px_rgba(20,20,20,0.15)] lg:block">
          <div className="sticky top-0 flex h-full min-h-[720px] flex-col items-center justify-center px-7 py-8">
            <div className="mb-5 flex h-10 w-full max-w-[360px] items-center justify-between rounded-full border border-black/[0.08] bg-white px-4 text-sm text-[#666666] ">
              <span className="truncate">{publicClientUrl}</span>
              <ExternalLink className="h-4 w-4 shrink-0" />
            </div>

            <div
              className="relative h-[640px] w-[330px] overflow-hidden rounded-[34px] border p-5 "
              style={{
                background: phoneBackground,
                color: selectedTheme.text,
                borderColor: selectedTheme.border,
              }}
            >
              <div className="absolute left-4 top-4 grid h-8 w-8 place-items-center rounded-full bg-white/80 text-black shadow-sm">
                <span className="text-lg font-semibold">✦</span>
              </div>

              <div className="relative flex h-full flex-col items-center pt-20 text-center">
                <div
                  className="mb-4 grid h-20 w-20 place-items-center overflow-hidden rounded-full border text-[inherit]"
                  style={{
                    borderColor: selectedTheme.border,
                    background: selectedTheme.avatarBg,
                  }}
                >
                  {page.profileImageUrl || page.logoUrl ? (
                    <img
                      src={page.profileImageUrl || page.logoUrl}
                      alt=""
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <span className="text-2xl font-semibold">
                      {(page.clientName || page.companyName || "B").charAt(0)}
                    </span>
                  )}
                </div>

                <h3
                  className="max-w-[260px] text-[22px] font-semibold leading-tight"
                  style={{ color: selectedTheme.text }}
                >
                  {page.clientName || page.companyName || "Client"}
                </h3>

                <p
                  className="mt-1 max-w-[260px] text-[13px] leading-relaxed"
                  style={{ color: selectedTheme.muted }}
                >
                  {page.pageTitle}
                </p>

                <p
                  className="mt-4 max-w-[260px] text-[13px] leading-relaxed"
                  style={{ color: selectedTheme.muted }}
                >
                  {page.pageDescription}
                </p>

                <div className="mt-6 w-full space-y-3">
                  <div
                    className="flex min-h-[54px] w-full items-center justify-between rounded-[14px] border px-4 text-left"
                    style={{
                      borderColor: selectedTheme.border,
                      background: selectedTheme.buttonBg,
                      color: selectedTheme.buttonText,
                    }}
                  >
                    <span className="text-sm font-medium">
                      {page.buttonLabel}
                    </span>
                    <span className="text-sm font-semibold">
                      {previewPrice}
                    </span>
                  </div>

                  {page.links.map((link) => (
                    <div
                      key={link.id}
                      className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-[14px] border px-4"
                      style={{
                        borderColor: selectedTheme.border,
                        background: "rgba(255,255,255,0.10)",
                        color: selectedTheme.text,
                      }}
                    >
                      <LinkIcon className="h-4 w-4 opacity-70" />
                      <span className="truncate text-sm font-medium">
                        {link.label || "Extra link"}
                      </span>
                    </div>
                  ))}
                </div>

                <p
                  className="mt-auto max-w-[260px] pb-3 text-[11px] leading-relaxed"
                  style={{ color: selectedTheme.muted }}
                >
                  {page.note}
                </p>
              </div>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}