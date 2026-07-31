"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { getAuth, onAuthStateChanged, type User } from "firebase/auth";
import { doc, getDoc, serverTimestamp, setDoc } from "firebase/firestore";
import { app, db } from "../../../lib/firebaseClient";

function normalizeE164(input: string) {
  return input.replace(/\s+/g, "").replace(/^00/, "+");
}

function looksLikeE164(v: string) {
  return /^\+\d{8,15}$/.test(v);
}

function slugify(input: string) {
  return input
    .toLowerCase()
    .trim()
    .replace(/&/g, " and ")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function OnboardingPhoneInner() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [projectReady, setProjectReady] = useState(false);
  const [projectId, setProjectId] = useState("");

  const [businessPhone, setBusinessPhone] = useState("");
  const [needNewNumber, setNeedNewNumber] = useState(false);

  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const normalizedPhone = useMemo(
    () => normalizeE164(businessPhone),
    [businessPhone]
  );

  const canContinue = needNewNumber ? true : looksLikeE164(normalizedPhone);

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
        const urlProjectId = searchParams.get("projectId") || "";

        const businessSnap = await getDoc(doc(db, "businesses", u.uid));

        const businessData = businessSnap.exists()
          ? (businessSnap.data() as {
              currentProjectId?: string;
              businessName?: string;
              slug?: string;
            })
          : {};

        const resolvedProjectId =
          urlProjectId ||
          businessData.currentProjectId ||
          businessData.slug ||
          slugify(businessData.businessName || "") ||
          "default-project";

        setProjectId(resolvedProjectId);

        const whatsappSnap = await getDoc(
          doc(
            db,
            "businesses",
            u.uid,
            "Projects",
            resolvedProjectId,
            "integrations",
            "whatsapp"
          )
        );

        if (whatsappSnap.exists()) {
          const whatsappData = whatsappSnap.data() as {
            businessNumberE164?: string | null;
            needsNewNumber?: boolean;
          };

          if (whatsappData.businessNumberE164) {
            setBusinessPhone(whatsappData.businessNumberE164);
          }

          if (typeof whatsappData.needsNewNumber === "boolean") {
            setNeedNewNumber(whatsappData.needsNewNumber);
          }
        }
      } catch (e) {
        console.error(e);
        setErr("Couldn’t load your project WhatsApp settings.");
      } finally {
        setProjectReady(true);
      }
    });

    return () => unsub();
  }, [router, searchParams]);

  async function onContinue() {
    if (!user) {
      setErr("Please sign in again.");
      return;
    }

    if (!projectId) {
      setErr("Missing project. Please go back and choose your project again.");
      return;
    }

    setBusy(true);
    setErr(null);

    try {
      const ownerUid = user.uid;

      if (!needNewNumber) {
        if (!normalizedPhone) {
          throw new Error("Please enter your WhatsApp business number.");
        }

        if (!looksLikeE164(normalizedPhone)) {
          throw new Error(
            "Phone number must be in E.164 format. Example: +4915123456789"
          );
        }
      }

      const whatsappPayload = {
        provider: "whatsapp",
        businessNumberE164: needNewNumber ? null : normalizedPhone,
        needsNewNumber: needNewNumber,
        status: needNewNumber ? "needs_new_number" : "number_added",
        ownerUid,
        projectId,
        updatedAt: serverTimestamp(),
      };

      await Promise.all([
        setDoc(
          doc(db, "businesses", ownerUid),
          {
            ownerUid,
            email: user.email ?? null,
            currentProjectId: projectId,
            onboarding: {
              step: "phone",
              currentProjectId: projectId,
              completedAt: serverTimestamp(),
            },
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ),

        setDoc(
          doc(db, "businesses", ownerUid, "Projects", projectId),
          {
            ownerUid,
            projectId,
            whatsapp: whatsappPayload,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ),

        setDoc(
          doc(
            db,
            "businesses",
            ownerUid,
            "Projects",
            projectId,
            "integrations",
            "whatsapp"
          ),
          whatsappPayload,
          { merge: true }
        ),
      ]);

      if (needNewNumber) {
        router.push(
          `/signup/get-new-business-phonenumber?projectId=${encodeURIComponent(
            projectId
          )}`
        );
      } else {
        router.push(
          `/signup/create-twilio-subaccount?projectId=${encodeURIComponent(
            projectId
          )}`
        );
      }
    } catch (e: any) {
      setErr(e?.message || "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  if (!authReady || !projectReady) {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center">
        <div className="h-6 w-6 rounded-full border-2 border-zinc-200 border-t-zinc-500 animate-spin" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-white flex flex-col">
      {/* Top bar */}
      <div className="mx-auto flex w-full max-w-6xl items-center justify-between px-8 pt-8">
        <img src="/Bantico_logo.svg" className="h-7 w-7" alt="Bantico" />

        <div className="flex items-center gap-2">
          <span className="h-1.5 w-8 rounded-full bg-brand" />
          <span className="h-1.5 w-8 rounded-full bg-brand" />
          <span className="h-1.5 w-8 rounded-full bg-zinc-200" />
          <span className="h-1.5 w-2 rounded-full bg-zinc-200" />
        </div>

        <div className="flex h-8 w-8 items-center justify-center rounded-full bg-zinc-100 text-xs font-semibold text-zinc-500">
          {user?.email?.[0]?.toUpperCase() ?? "E"}
        </div>
      </div>

      {/* Center */}
      <div className="mx-auto flex w-full max-w-6xl flex-1 items-center justify-center px-6">
        <div className="w-full max-w-md text-center">
          <h1 className="text-[20px] font-medium text-zinc-900">
            Add your WhatsApp number
          </h1>

          <p className="mt-1 text-[13px] text-zinc-400">
            Add the WhatsApp number for this project, or get a new one.
          </p>

          <div className="mt-8">
            {/* Toggle */}
            <button
              type="button"
              onClick={() => setNeedNewNumber((v) => !v)}
              className="mx-auto flex w-[420px] max-w-full items-center justify-between rounded-2xl bg-zinc-100 px-5 py-4 text-sm text-zinc-900"
            >
              <span>Get a WhatsApp Business number</span>

              <span
                className={[
                  "h-5 w-9 rounded-full p-0.5 transition",
                  needNewNumber ? "bg-brand" : "bg-zinc-300",
                ].join(" ")}
              >
                <span
                  className={[
                    "block h-4 w-4 rounded-full bg-white transition",
                    needNewNumber ? "translate-x-4" : "translate-x-0",
                  ].join(" ")}
                />
              </span>
            </button>

            {/* Phone input */}
            <input
              value={needNewNumber ? "" : businessPhone}
              onChange={(e) => setBusinessPhone(e.target.value)}
              placeholder="WhatsApp business number, e.g. +4915123456789"
              disabled={needNewNumber}
              className="mx-auto mt-3 w-[420px] max-w-full rounded-2xl bg-zinc-100 px-5 py-3 text-sm text-zinc-900 placeholder:text-zinc-400 outline-none ring-1 ring-transparent focus:bg-white focus:ring-brand/30 disabled:opacity-60"
              autoComplete="tel"
            />

            <p className="mx-auto mt-2 w-[420px] max-w-full text-left text-[12px] text-zinc-400">
              {needNewNumber
                ? "We’ll help you choose a new WhatsApp Business number for this project in the next step."
                : "Use E.164 format. The number must start with +. Example: +4915123456789"}
            </p>

            {err ? <p className="mt-3 text-sm text-rose-600">{err}</p> : null}

            <button
              onClick={onContinue}
              disabled={busy || !canContinue || !projectId}
              className="mx-auto mt-5 block w-[420px] max-w-full rounded-2xl bg-brand py-3.5 text-sm font-medium text-[#F8EBF5] disabled:opacity-50"
            >
              {busy ? "Saving..." : "Continue"}
            </button>
          </div>
        </div>
      </div>

      {/* Footer */}
      <div className="mt-auto pb-10">
        <div className="flex items-center justify-center gap-8 text-[12px] text-zinc-400">
          <button className="hover:text-zinc-600" type="button">
            Terms
          </button>

          <button className="hover:text-zinc-600" type="button">
            Privacy
          </button>
        </div>
      </div>
    </div>
  );
}

export default function OnboardingPhonePage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-white flex items-center justify-center">
          <div className="h-6 w-6 rounded-full border-2 border-zinc-200 border-t-zinc-500 animate-spin" />
        </div>
      }
    >
      <OnboardingPhoneInner />
    </Suspense>
  );
}