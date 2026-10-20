"use client";

/**
 * Bantico workspace access: seven days from the server-created workspace timestamp,
 * followed by Stripe-controlled paid access. Replaces the old immediate paywall.
 *
 * NOTE: This component protects the UI. Cloud Functions, API routes and background
 * jobs must independently enforce the same entitlement on the server.
 */
import React, { useCallback, useEffect, useState } from "react";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  where,
} from "firebase/firestore";
import { onAuthStateChanged, signOut } from "firebase/auth";
import { LoaderCircle } from "lucide-react";
import { auth, db } from "@/lib/firebaseClient";
import PricingPlansModal, { type BanticoPaidPlan } from "./PricingPlansModal";

const TRIAL_LENGTH_MS = 7 * 24 * 60 * 60 * 1000;
const ORGANISATION_ID_KEY = "bantico.signup.organisationId";
const WORKSPACE_ID_KEY = "bantico.signup.workspaceId";
const SIGNUP_STORAGE_KEY = "bantico_signup_draft";
const INTERNAL_ADMIN_ORGANISATION_ID = "LuUuaL9YM31ZVwrbyWpj";
const INTERNAL_ADMIN_WORKSPACE_ID = "SqHlkmTgPE0LHIvFOgeB";

type PaidPlan = BanticoPaidPlan;

type WorkspaceIds = { organisationId: string; workspaceId: string };
type AccessState = "loading" | "allowed" | "trial-ended" | "unavailable";
type RecordData = Record<string, unknown>;

type FirestoreTimestampLike = { toMillis?: () => number; seconds?: number };

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function record(value: unknown): RecordData {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as RecordData) : {};
}

/** Only read Firestore's server-written createdAt; never a browser timestamp. */
function createdAtMillis(value: unknown): number | null {
  if (!value || typeof value !== "object") return null;
  const timestamp = value as FirestoreTimestampLike;
  const millis = typeof timestamp.toMillis === "function"
    ? timestamp.toMillis()
    : typeof timestamp.seconds === "number" ? timestamp.seconds * 1000 : NaN;
  // Unset, malformed or future-dated timestamps must not grant another trial.
  return Number.isFinite(millis) && millis > 0 && millis <= Date.now() + 60_000
    ? millis : null;
}

function paidAccess(workspace: RecordData): boolean {
  const billing = record(workspace.billing);
  const status = str(billing.status).toLowerCase();
  // The Stripe webhook owns these entitlements. Don't set them during signup.
  // Stripe's "trialing" status is not proof of payment: our free trial is
  // capped at seven days from workspace creation, regardless of Stripe trial length.
  // A stale accessAllowed flag must never reopen an ended/canceled workspace.
  // Keep a deliberate past_due grace period only when the Stripe webhook grants it.
  return billing.internalAccess === true ||
    (status === "active" && billing.accessAllowed !== false) ||
    (status === "past_due" && billing.accessAllowed === true);
}

function activeMember(member: RecordData): boolean {
  const status = str(member.status).toLowerCase();
  return member.active !== false && !["inactive", "disabled", "deleted", "removed"].includes(status);
}

function billingAdmin(member: RecordData): boolean {
  const role = str(member.role).toLowerCase();
  return member.isOwner === true || role === "owner" || role === "admin";
}

function readStoredWorkspaceIds(): WorkspaceIds | null {
  if (typeof window === "undefined") return null;
  let organisationId = "";
  let workspaceId = "";
  try {
    organisationId = str(window.sessionStorage.getItem(ORGANISATION_ID_KEY)) ||
      str(window.localStorage.getItem("banticoOrganisationId")) ||
      str(window.localStorage.getItem("organisationId"));
    workspaceId = str(window.sessionStorage.getItem(WORKSPACE_ID_KEY)) ||
      str(window.localStorage.getItem("bantico:selectedWorkspaceId")) ||
      str(window.localStorage.getItem("workspaceId"));
    const draft = record(JSON.parse(window.sessionStorage.getItem(SIGNUP_STORAGE_KEY) || "{}"));
    organisationId ||= str(draft.organisationId);
    workspaceId ||= str(draft.workspaceId);
  } catch { /* Old or blocked storage must not create a new free trial. */ }
  return organisationId && workspaceId ? { organisationId, workspaceId } : null;
}

function storeWorkspaceIds(ids: WorkspaceIds) {
  try {
    window.sessionStorage.setItem(ORGANISATION_ID_KEY, ids.organisationId);
    window.sessionStorage.setItem(WORKSPACE_ID_KEY, ids.workspaceId);
    window.localStorage.setItem("banticoOrganisationId", ids.organisationId);
    window.localStorage.setItem("organisationId", ids.organisationId);
    window.localStorage.setItem("bantico:selectedWorkspaceId", ids.workspaceId);
    window.localStorage.setItem("workspaceId", ids.workspaceId);
  } catch { /* Optional convenience cache only. */ }
}

/** Verify cached IDs against the signed-in user; don't trust localStorage alone. */
async function validWorkspace(ids: WorkspaceIds, uid: string): Promise<boolean> {
  try {
    const workspaceRef = doc(db, "Organisation", ids.organisationId, "WorkSpace", ids.workspaceId);
    const workspace = await getDoc(workspaceRef);
    if (!workspace.exists()) return false;
    if (workspace.data().ownerUid === uid) return true;
    const person = await getDoc(doc(workspaceRef, "People", uid));
    return person.exists() && activeMember(person.data() as RecordData);
  } catch { return false; }
}

/** Recover IDs if browser storage is cleared; this must not bypass the trial. */
async function resolveWorkspaceIds(uid: string): Promise<WorkspaceIds | null> {
  const cached = readStoredWorkspaceIds();
  if (cached && await validWorkspace(cached, uid)) return cached;

  // New self-service signup uses uid for both Organisation and WorkSpace.
  const canonical = { organisationId: uid, workspaceId: uid };
  if (await validWorkspace(canonical, uid)) {
    storeWorkspaceIds(canonical);
    return canonical;
  }

  // Existing owner workspaces may have random Firestore document IDs.
  const organisations = await getDocs(query(
    collection(db, "Organisation"), where("ownerUid", "==", uid), limit(10),
  ));
  for (const organisation of organisations.docs) {
    const data = organisation.data();
    const candidateIds = [str(data.currentWorkspaceId), str(data.defaultWorkspaceId)].filter(Boolean);
    for (const workspaceId of candidateIds) {
      const ids = { organisationId: organisation.id, workspaceId };
      if (await validWorkspace(ids, uid)) { storeWorkspaceIds(ids); return ids; }
    }
    const workspaceQuery = await getDocs(query(
      collection(db, "Organisation", organisation.id, "WorkSpace"),
      where("ownerUid", "==", uid), limit(5),
    ));
    for (const workspace of workspaceQuery.docs) {
      const ids = { organisationId: organisation.id, workspaceId: workspace.id };
      if (await validWorkspace(ids, uid)) { storeWorkspaceIds(ids); return ids; }
    }
  }
  return null;
}

export default function SubscriptionAccessGate({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<AccessState>("loading");
  const [workspaceIds, setWorkspaceIds] = useState<WorkspaceIds | null>(null);
  const [canManageBilling, setCanManageBilling] = useState(false);
  const [hasStripeCustomer, setHasStripeCustomer] = useState(false);
  const [billingBusy, setBillingBusy] = useState(false);
  const [billingError, setBillingError] = useState("");

  useEffect(() => {
    let disposed = false;
    let sequence = 0;
    let unsubWorkspace: (() => void) | null = null;
    let unsubMember: (() => void) | null = null;
    let unsubInternal: (() => void) | null = null;
    let checkTimer: ReturnType<typeof setInterval> | null = null;

    function stopListeners() {
      unsubWorkspace?.(); unsubWorkspace = null;
      unsubMember?.(); unsubMember = null;
      unsubInternal?.(); unsubInternal = null;
      if (checkTimer) { clearInterval(checkTimer); checkTimer = null; }
    }

    const unsubAuth = onAuthStateChanged(auth, user => {
      stopListeners();
      const run = ++sequence;
      setState("loading");
      setWorkspaceIds(null);
      setBillingError("");
      setCanManageBilling(false);
      setHasStripeCustomer(false);

      if (!user) {
        // Authentication/redirect guards are handled by the platform shell.
        setState("allowed");
        return;
      }

      void (async () => {
        try {
          const ids = await resolveWorkspaceIds(user.uid);
          if (disposed || run !== sequence) return;
          if (!ids) {
            // Internal operators may not have a customer workspace assigned.
            // Check their actual internal-team membership before denying access.
            try {
              const internal = await getDoc(doc(db, "Organisation", INTERNAL_ADMIN_ORGANISATION_ID,
                "WorkSpace", INTERNAL_ADMIN_WORKSPACE_ID, "People", user.uid));
              if (!disposed && run === sequence) setState(
                internal.exists() && activeMember(internal.data() as RecordData)
                  ? "allowed" : "unavailable",
              );
            } catch { if (!disposed && run === sequence) setState("unavailable"); }
            return;
          }
          setWorkspaceIds(ids);

          let workspaceData: RecordData | null = null;
          let workspaceResolved = false;
          let workspaceFailed = false;
          let internalResolved = false;
          let internalAllowed = false;
          let memberAllowed = false;

          const evaluate = () => {
            if (disposed || run !== sequence) return;
            if (internalAllowed) { setState("allowed"); return; }
            if (workspaceFailed) { setState(internalResolved ? "unavailable" : "loading"); return; }
            if (!workspaceResolved || !internalResolved) { setState("loading"); return; }
            if (!workspaceData) { setState("unavailable"); return; }

            const billing = record(workspaceData.billing);
            setHasStripeCustomer(Boolean(str(billing.stripeCustomerId)));
            setCanManageBilling(memberAllowed || workspaceData.ownerUid === user.uid);
            if (paidAccess(workspaceData)) { setState("allowed"); return; }

            const trialStart = createdAtMillis(workspaceData.createdAt);
            const trialIsActive = trialStart !== null && Date.now() < trialStart + TRIAL_LENGTH_MS;
            setState(trialIsActive ? "allowed" : "trial-ended");
          };

          unsubWorkspace = onSnapshot(
            doc(db, "Organisation", ids.organisationId, "WorkSpace", ids.workspaceId),
            snapshot => {
              workspaceResolved = true;
              workspaceFailed = !snapshot.exists();
              workspaceData = snapshot.exists() ? (snapshot.data() as RecordData) : null;
              evaluate();
            }, error => {
              console.error("[TrialAccessGate] Workspace lookup failed:", error);
              workspaceResolved = true;
              workspaceFailed = true;
              evaluate();
            },
          );

          unsubInternal = onSnapshot(
            doc(db, "Organisation", INTERNAL_ADMIN_ORGANISATION_ID, "WorkSpace",
              INTERNAL_ADMIN_WORKSPACE_ID, "People", user.uid),
            snapshot => {
              internalResolved = true;
              internalAllowed = snapshot.exists() && activeMember(snapshot.data() as RecordData);
              evaluate();
            }, () => { internalResolved = true; internalAllowed = false; evaluate(); },
          );

          unsubMember = onSnapshot(
            doc(db, "Organisation", ids.organisationId, "WorkSpace", ids.workspaceId, "People", user.uid),
            snapshot => {
              memberAllowed = snapshot.exists() && activeMember(snapshot.data() as RecordData)
                && billingAdmin(snapshot.data() as RecordData);
              evaluate();
            }, () => { memberAllowed = false; evaluate(); },
          );

          // Expire access even when the tab remains open past the seventh day.
          checkTimer = setInterval(evaluate, 15_000);
        } catch (error) {
          console.error("[TrialAccessGate] Workspace resolution failed:", error);
          if (!disposed && run === sequence) setState("unavailable");
        }
      })();
    }, error => {
      console.error("[TrialAccessGate] Auth check failed:", error);
      if (!disposed) setState("unavailable");
    });

    return () => {
      disposed = true; ++sequence;
      unsubAuth(); stopListeners();
    };
  }, []);

  const [selectedPlan, setSelectedPlan] = useState<PaidPlan>("team");
  const [signingOut, setSigningOut] = useState(false);

  const openCheckout = useCallback(async () => {
    if (!workspaceIds || billingBusy || !canManageBilling) return;
    setBillingBusy(true); setBillingError("");
    try {
      const user = auth.currentUser;
      if (!user) throw new Error("Please sign in again.");
      const token = await user.getIdToken();
      // Price is resolved server-side from Stripe, never supplied by the browser.
      const response = await fetch("/api/stripe/create-checkout-session", {
        method: "POST",
        headers: {"Content-Type":"application/json", Authorization:`Bearer ${token}`},
        body: JSON.stringify({...workspaceIds, plan:selectedPlan, interval:"month"}),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || typeof data?.url !== "string")
        throw new Error(data?.error || data?.message || "Stripe checkout could not be opened.");
      const redirect = new URL(data.url);
      if (redirect.protocol !== "https:" || !(redirect.hostname === "stripe.com" || redirect.hostname.endsWith(".stripe.com")))
        throw new Error("Invalid Stripe checkout URL.");
      window.location.assign(redirect.toString());
    } catch (error) {
      setBillingError(error instanceof Error ? error.message : "Could not open checkout.");
      setBillingBusy(false);
    }
  }, [workspaceIds, billingBusy, canManageBilling, selectedPlan]);

  const openPortal = useCallback(async () => {
    if (!workspaceIds || billingBusy || !canManageBilling || !hasStripeCustomer) return;
    setBillingBusy(true); setBillingError("");
    try {
      const user = auth.currentUser;
      if (!user) throw new Error("Please sign in again.");
      const token = await user.getIdToken();
      const projectId = str(auth.app.options.projectId);
      const endpoint = str(process.env.NEXT_PUBLIC_CREATE_STRIPE_PORTAL_SESSION_URL) ||
        (projectId ? `https://europe-west3-${projectId}.cloudfunctions.net/createStripePortalSession` : "");
      if (!endpoint) throw new Error("Billing portal is not configured.");
      const response = await fetch(endpoint, {
        method:"POST", headers:{"Content-Type":"application/json", Authorization:`Bearer ${token}`},
        body:JSON.stringify({...workspaceIds, returnUrl:window.location.href}),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || typeof data?.url !== "string")
        throw new Error(data?.error || data?.message || "Could not open billing.");
      const redirect = new URL(data.url);
      if (redirect.protocol !== "https:" || !(redirect.hostname === "stripe.com" || redirect.hostname.endsWith(".stripe.com")))
        throw new Error("Invalid Stripe billing URL.");
      window.location.assign(redirect.toString());
    } catch (error) {
      setBillingError(error instanceof Error ? error.message : "Could not open billing.");
      setBillingBusy(false);
    }
  }, [workspaceIds, billingBusy, canManageBilling, hasStripeCustomer]);

  const logOut = useCallback(async () => {
    setSigningOut(true);
    try { await signOut(auth); window.location.assign("/login"); }
    catch { setSigningOut(false); setBillingError("Couldn't sign you out."); }
  }, []);

  if (state === "loading") {
    return <div className="flex min-h-screen w-full items-center justify-center bg-[#fafafa]">
      <LoaderCircle size={21} className="animate-spin text-[#777]" aria-label="Checking access" />
    </div>;
  }

  if (state === "unavailable") {
    return <div className="flex min-h-screen items-center justify-center bg-[#fafafa] px-6 text-[#252525]">
      <div className="w-full max-w-[390px] space-y-4">
        <img src="/Bantico_logo.svg" alt="Bantico" width={34} height={34} />
        <h1 className="text-xl font-medium">We couldn't load your workspace</h1>
        <p className="text-sm leading-6 text-[#737373]">Please refresh to try again. If you're still setting up your account, complete onboarding first.</p>
        <div className="flex flex-wrap gap-3">
          <button onClick={() => window.location.reload()} className="rounded-lg bg-black px-4 py-2.5 text-sm text-white">Try again</button>
          <a href="/signup/onboarding" className="rounded-lg border border-[#dedede] px-4 py-2.5 text-sm">Return to onboarding</a>
        </div>
      </div>
    </div>;
  }

  if (state === "trial-ended") {
    // This is the same comparison used by the header button, but blocking.
    // Protected children are NOT mounted while the Stripe-backed gate is closed.
    return <>
      <main className="min-h-screen bg-[#f7f7f7]" />
      <PricingPlansModal
        open
        blocking
        trialEnded
        selectedPlan={selectedPlan}
        onSelectPlan={(plan) => { setSelectedPlan(plan); setBillingError(""); }}
        onCheckout={() => void openCheckout()}
        onPortal={() => void openPortal()}
        onLogout={() => void logOut()}
        busy={billingBusy || signingOut}
        error={billingError}
        hasStripeCustomer={hasStripeCustomer}
        canManageBilling={canManageBilling}
      />
    </>;
  }

  return <>{children}</>;
}
