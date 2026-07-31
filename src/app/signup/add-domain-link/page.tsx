"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { getAuth, onAuthStateChanged, type User } from "firebase/auth";
import { doc, getDoc, serverTimestamp, setDoc } from "firebase/firestore";
import { app, db } from "../../../lib/firebaseClient";

type BanticoTrackerWindow = Window & {
  bantico?: {
    track?: (event: string, payload?: Record<string, unknown>) => void;
  };
};

type DomainSource = {
  websiteUrl?: string;
  business_domain_link?: string;
  domain?: string;
  currentProjectId?: string;
  lastConnectedProjectId?: string;
};

function normalizeDomain(input: string) {
  const value = input.trim();
  if (!value) return "";

  const withProtocol = /^https?:\/\//i.test(value)
    ? value
    : `https://${value}`;

  try {
    const url = new URL(withProtocol);
    return `${url.protocol}//${url.hostname}`.toLowerCase();
  } catch {
    return value;
  }
}

function isValidDomain(input: string) {
  const value = input.trim();
  if (!value) return false;

  const withProtocol = /^https?:\/\//i.test(value)
    ? value
    : `https://${value}`;

  try {
    const url = new URL(withProtocol);
    return Boolean(url.hostname && url.hostname.includes("."));
  } catch {
    return false;
  }
}

function getUrlProjectId() {
  if (typeof window === "undefined") return "";

  return new URLSearchParams(window.location.search).get("projectId") || "";
}

function getDomainHost(input: string) {
  try {
    const url = new URL(input);
    return url.hostname.toLowerCase();
  } catch {
    return "";
  }
}

function trackBanticoEvent(event: string, payload?: Record<string, unknown>) {
  if (typeof window === "undefined") return;

  const w = window as BanticoTrackerWindow;
  w.bantico?.track?.(event, payload);
}

function ArrowLeftIcon() {
  return (
    <svg
      viewBox="0 0 256 256"
      fill="currentColor"
      className="h-3 w-3"
      aria-hidden="true"
    >
      <path d="M228,128a12,12,0,0,1-12,12H69l51.52,51.51a12,12,0,0,1-17,17l-72-72a12,12,0,0,1,0-17l72-72a12,12,0,0,1,17,17L69,116H216A12,12,0,0,1,228,128Z" />
    </svg>
  );
}

export default function OnboardingDomainPage() {
  const router = useRouter();

  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [projectReady, setProjectReady] = useState(false);

  const [projectId, setProjectId] = useState("");
  const [domain, setDomain] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const normalizedDomain = useMemo(() => normalizeDomain(domain), [domain]);
  const domainIsValid = useMemo(() => isValidDomain(domain), [domain]);

  const FUNCTIONS_BASE_URL =
    process.env.NEXT_PUBLIC_FIREBASE_FUNCTIONS_URL ||
    "https://europe-west3-bantico-4d895.cloudfunctions.net";

  useEffect(() => {
    const auth = getAuth(app);

    const unsub = onAuthStateChanged(auth, async (u) => {
      setUser(u);
      setAuthReady(true);

      if (!u) {
        router.replace("/signup");
        return;
      }

      try {
        setProjectReady(false);

        const urlProjectId = getUrlProjectId();

        const businessRef = doc(db, "businesses", u.uid);
        const businessSnap = await getDoc(businessRef);

        const businessData = businessSnap.exists()
          ? (businessSnap.data() as DomainSource)
          : {};

        const storedProjectId =
          typeof window !== "undefined"
            ? window.localStorage.getItem(`bantico.currentProjectId.${u.uid}`) ||
              ""
            : "";

        const resolvedProjectId =
          urlProjectId ||
          businessData.currentProjectId ||
          storedProjectId ||
          businessData.lastConnectedProjectId ||
          "";

        setProjectId(resolvedProjectId);

        if (resolvedProjectId && typeof window !== "undefined") {
          window.localStorage.setItem(
            `bantico.currentProjectId.${u.uid}`,
            resolvedProjectId
          );
        }

        let projectData: DomainSource = {};
        let projectGeneralData: DomainSource = {};

        if (resolvedProjectId) {
          const [projectSnap, projectGeneralSnap] = await Promise.all([
            getDoc(doc(db, "businesses", u.uid, "Projects", resolvedProjectId)),
            getDoc(
              doc(
                db,
                "businesses",
                u.uid,
                "Projects",
                resolvedProjectId,
                "settings",
                "general"
              )
            ),
          ]);

          projectData = projectSnap.exists()
            ? (projectSnap.data() as DomainSource)
            : {};

          projectGeneralData = projectGeneralSnap.exists()
            ? (projectGeneralSnap.data() as DomainSource)
            : {};
        }

        const legacyGeneralSnap = await getDoc(
          doc(db, "businesses", u.uid, "settings", "general")
        );

        const legacyGeneralData = legacyGeneralSnap.exists()
          ? (legacyGeneralSnap.data() as DomainSource)
          : {};

        const existingDomain =
          projectGeneralData.websiteUrl ||
          projectGeneralData.business_domain_link ||
          projectGeneralData.domain ||
          projectData.websiteUrl ||
          projectData.business_domain_link ||
          projectData.domain ||
          legacyGeneralData.websiteUrl ||
          legacyGeneralData.business_domain_link ||
          legacyGeneralData.domain ||
          businessData.websiteUrl ||
          businessData.business_domain_link ||
          businessData.domain ||
          "";

        if (existingDomain) {
          setDomain(existingDomain);
        }
      } catch (error) {
        console.error("Could not load website:", error);
        setErr("Couldn’t load your website.");
      } finally {
        setProjectReady(true);
      }
    });

    return () => unsub();
  }, [router]);

  async function syncWebsitePages(params: {
    uid: string;
    projectId: string;
    websiteUrl: string;
  }) {
    try {
      const auth = getAuth(app);
      const currentUser = auth.currentUser;
      if (!currentUser) return;

      const idToken = await currentUser.getIdToken();

      await fetch(`${FUNCTIONS_BASE_URL}/syncWebsitePagesFromSitemap`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          businessId: params.uid,
          ownerUid: params.uid,
          projectId: params.projectId,
          websiteUrl: params.websiteUrl,
        }),
      });
    } catch (error) {
      console.error("Failed to sync website pages from sitemap", error);
    }
  }

  function onBack() {
    router.push("/signup/add-username?step=businessName");
  }

  async function onContinue() {
    if (!user) {
      setErr("Not signed in. Please go back and sign in again.");
      return;
    }

    if (!isValidDomain(domain)) {
      setErr("Please enter a valid website URL or domain.");
      return;
    }

    setBusy(true);
    setErr(null);

    try {
      const ownerUid = user.uid;
      const ownerEmail = user.email ?? null;

      const cleanWebsiteUrl = normalizeDomain(domain);
      const websiteHost = getDomainHost(cleanWebsiteUrl);

      if (typeof window !== "undefined") {
        window.localStorage.setItem("bantico.websiteUrl", cleanWebsiteUrl);

        if (projectId) {
          window.localStorage.setItem(
            `bantico.currentProjectId.${ownerUid}`,
            projectId
          );
        }
      }

      const writes = [
        setDoc(
          doc(db, "users", ownerUid),
          {
            id: ownerUid,
            uid: ownerUid,
            email: ownerEmail,
            websiteUrl: cleanWebsiteUrl,
            domain: cleanWebsiteUrl,
            domainHost: websiteHost,
            onboarding: {
              step: "website",
              websiteUrl: cleanWebsiteUrl,
              domainHost: websiteHost,
              websiteCompletedAt: serverTimestamp(),
            },
            updatedAt: serverTimestamp(),
            createdAt: serverTimestamp(),
          },
          { merge: true }
        ),

        setDoc(
          doc(db, "businesses", ownerUid),
          {
            id: ownerUid,
            businessId: ownerUid,
            ownerUid,
            createdBy: ownerUid,
            ownerEmail,
            email: ownerEmail,

            ...(projectId
              ? {
                  currentProjectId: projectId,
                }
              : {}),

            business_domain_link: cleanWebsiteUrl,
            websiteUrl: cleanWebsiteUrl,
            domain: cleanWebsiteUrl,
            domainHost: websiteHost,

            onboarding: {
              step: "website",
              websiteUrl: cleanWebsiteUrl,
              domainHost: websiteHost,
              websiteCompletedAt: serverTimestamp(),
            },

            status: "active",
            updatedAt: serverTimestamp(),
            createdAt: serverTimestamp(),
          },
          { merge: true }
        ),

        setDoc(
          doc(db, "businesses", ownerUid, "settings", "general"),
          {
            websiteUrl: cleanWebsiteUrl,
            business_domain_link: cleanWebsiteUrl,
            domain: cleanWebsiteUrl,
            domainHost: websiteHost,

            ...(projectId
              ? {
                  currentProjectId: projectId,
                }
              : {}),

            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ),

        setDoc(
          doc(db, "users", ownerUid, "prefs", "bantico"),
          {
            websiteUrl: cleanWebsiteUrl,
            domain: cleanWebsiteUrl,
            domainHost: websiteHost,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ),
      ];

      if (projectId) {
        writes.push(
          setDoc(
            doc(db, "businesses", ownerUid, "Projects", projectId),
            {
              id: projectId,
              ownerUid,
              businessId: ownerUid,

              websiteUrl: cleanWebsiteUrl,
              business_domain_link: cleanWebsiteUrl,
              domain: cleanWebsiteUrl,
              domainHost: websiteHost,

              onboarding: {
                domain: {
                  status: "completed",
                  websiteUrl: cleanWebsiteUrl,
                  domainHost: websiteHost,
                  completedAt: serverTimestamp(),
                },
              },

              updatedAt: serverTimestamp(),
            },
            { merge: true }
          )
        );

        writes.push(
          setDoc(
            doc(
              db,
              "businesses",
              ownerUid,
              "Projects",
              projectId,
              "settings",
              "general"
            ),
            {
              websiteUrl: cleanWebsiteUrl,
              business_domain_link: cleanWebsiteUrl,
              domain: cleanWebsiteUrl,
              domainHost: websiteHost,
              updatedAt: serverTimestamp(),
            },
            { merge: true }
          )
        );
      }

      await Promise.all(writes);

      if (projectId) {
        await syncWebsitePages({
          uid: ownerUid,
          projectId,
          websiteUrl: cleanWebsiteUrl,
        });
      }

      trackBanticoEvent("website_added", {
        userId: ownerUid,
        ownerUid,
        businessId: ownerUid,
        projectId: projectId || null,
        domain: cleanWebsiteUrl,
        domainHost: websiteHost,
      });

      router.push("/signup/add-username?step=outreachType");
    } catch (e: any) {
      setErr(e?.message || "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  if (!authReady || !projectReady) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-[#F7F7F7]">
        <div className="h-5 w-5 animate-spin rounded-full border-2 border-[#d9dde5] border-t-[#111827]" />
      </div>
    );
  }

  return (
    <div className="relative min-h-dvh w-full bg-[#F7F7F7] text-[#111827]">
      <div className="absolute left-0 top-0 flex h-1 w-full items-center bg-white">
        <div className="h-1 w-[44.4444%] bg-[#2563eb] transition-all duration-300" />
        <div className="h-1 flex-1 bg-[#e7e9ee]" />
      </div>

      <div className="absolute left-4 top-4">
        <button
          type="button"
          onClick={() => router.push("/")}
          className="flex items-center gap-2"
          aria-label="Bantico"
        >
          <img
            src="/Bantico_logo.svg"
            className="h-6 w-6 object-contain"
            alt="Bantico"
            draggable={false}
          />
        </button>
      </div>

      <div className="mx-auto flex w-full max-w-[520px] flex-col gap-8 px-4 pb-8 pt-[128px]">
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onBack}
                className="relative inline-flex h-7 items-center justify-center rounded border border-transparent px-2 text-[#111827] transition hover:bg-black/[0.05]"
                aria-label="Go back"
              >
                <ArrowLeftIcon />
              </button>

              <h1 className="font-serif text-3xl font-normal leading-[0.95] tracking-[-0.055em] text-[#111111]">
                Add your website
              </h1>
            </div>

            <p className="max-w-[430px] font-sans text-sm font-normal leading-[1.45] text-[#69707d]">
              This is the website Bantico will watch for lead visits, pricing
              views, signups, and return activity.
            </p>
          </div>
        </div>

        <form
          className="flex flex-col gap-12"
          onSubmit={(e) => {
            e.preventDefault();

            if (!busy && domainIsValid) {
              onContinue();
            }
          }}
        >
          <div className="flex flex-col gap-2">
            <div className="flex w-full flex-col gap-1">
              <label
                htmlFor="domain"
                className="select-none text-xs font-semibold text-[#111827]"
              >
                Website URL
              </label>

              <div className="group relative flex h-[36px] w-full items-center rounded border border-[#d8dce3] bg-white transition hover:border-[#b8beca] focus-within:border-[#111827] focus-within:ring-1 focus-within:ring-[#111827]">
                <input
                  id="domain"
                  value={domain}
                  onChange={(e) => {
                    setDomain(e.target.value);
                    setErr(null);
                  }}
                  placeholder="https://yourwebsite.com"
                  className="h-full w-full bg-transparent px-3 text-sm text-[#111827] outline-none placeholder:text-[#a0a6b1]"
                  autoComplete="url"
                  inputMode="url"
                />
              </div>

              <p className="mt-2 text-xs leading-[1.4] text-[#69707d]">
                You can enter your domain with or without https://
              </p>

              {domain.trim() && domainIsValid ? (
                <p className="mt-1 text-xs leading-[1.4] text-[#69707d]">
                  Bantico will save it as{" "}
                  <span className="font-medium text-[#111827]">
                    {normalizedDomain}
                  </span>
                  .
                </p>
              ) : null}

              {err ? (
                <p className="mt-3 text-sm text-rose-600">{err}</p>
              ) : null}
            </div>
          </div>

          <button
            type="submit"
            disabled={busy || !domain.trim() || !domainIsValid}
            className="inline-flex h-9 w-fit items-center justify-center rounded border border-transparent bg-[#111827] px-3 text-sm font-medium text-white transition hover:bg-[#252f3f] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? "Saving..." : "Continue"}
          </button>
        </form>
      </div>
    </div>
  );
}