// FILE: app/signup/page.tsx
// Serus register-page layout, adapted to Bantico with working account details and verification.
// Bantico email OTP, Google Firebase auth, analytics, and workspace lookup.
// Successful signup continues to /signup/onboarding; existing users go to their workspace.
"use client";

import React, {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
} from "react";
import { useRouter } from "next/navigation";
import {
  getAuth,
  getAdditionalUserInfo,
  GoogleAuthProvider,
  updateProfile,
  onAuthStateChanged,
  signInWithCustomToken,
  signInWithPopup,
} from "firebase/auth";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query as firestoreQuery,
  where,
} from "firebase/firestore";

import {
  app,
  db,
} from "../../lib/firebaseClient";
import {
  identifyMixpanelUser,
  setMixpanelPeople,
  trackMixpanel,
} from "../../components/analytics/MixpanelAnalytics";

const REQUEST_EMAIL_CODE_URL =
  process.env.NEXT_PUBLIC_REQUEST_EMAIL_CODE_URL ||
  "https://requestemailcode-d75swaux4a-ey.a.run.app";

const ONBOARDING_PATH = "/signup/onboarding";

const GET_AUTH_TOKEN_URL =
  process.env.NEXT_PUBLIC_GET_AUTH_TOKEN_URL ||
  "https://getauthtoken-d75swaux4a-ey.a.run.app";

function GoogleIcon() {
  return (
    <svg
      aria-hidden="true"
      className="h-4 w-4 shrink-0"
      viewBox="0 0 2444 2501"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <path
        d="M2443.99 1278.22C2443.99 1175.74 2435.67 1100.95 2417.68 1023.4H1247.42V1485.96H1934.33C1920.49 1600.91 1845.7 1774.03 1679.51 1890.35L1677.18 1905.84L2047.19 2192.48L2072.83 2195.04C2308.26 1977.61 2443.99 1657.69 2443.99 1278.22Z"
        fill="#4285F4"
      />
      <path
        d="M1247.42 2496.95C1583.95 2496.95 1866.47 2386.15 2072.83 2195.04L1679.51 1890.35C1574.26 1963.75 1432.99 2014.99 1247.42 2014.99C917.809 2014.99 638.057 1797.57 538.334 1497.04L523.716 1498.28L138.971 1796.04L133.939 1810.03C338.905 2217.19 759.922 2496.95 1247.42 2496.95Z"
        fill="#34A853"
      />
      <path
        d="M538.334 1497.04C512.021 1419.49 496.792 1336.39 496.792 1250.53C496.792 1164.65 512.021 1081.56 536.949 1004.01L536.252 987.491L146.685 684.949L133.939 691.012C49.4625 859.974 0.989746 1049.71 0.989746 1250.53C0.989746 1451.34 49.4625 1641.07 133.939 1810.03L538.334 1497.04Z"
        fill="#FBBC05"
      />
      <path
        d="M1247.42 486.046C1481.47 486.046 1639.34 587.145 1729.37 671.631L2081.14 328.168C1865.1 127.355 1583.95 4.09668 1247.42 4.09668C759.922 4.09668 338.905 283.849 133.939 691.012L536.949 1004.01C638.058 703.481 917.809 486.046 1247.42 486.046Z"
        fill="#EB4335"
      />
    </svg>
  );
}

function isValidEmail(
  value: string,
) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(
    value.trim(),
  );
}

type JsonObject =
  Record<string, unknown>;

async function postJson<T extends JsonObject>(
  url: string,
  body: JsonObject,
): Promise<T> {
  const response =
    await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type":
          "application/json",
      },
      body: JSON.stringify(body),
    });

  let data:
    | JsonObject
    | null = null;

  try {
    data =
      (await response.json()) as
        JsonObject;
  } catch {
    data = null;
  }

  if (!response.ok) {
    const message =
      typeof data?.error ===
      "string"
        ? data.error
        : typeof data?.details ===
            "string"
          ? data.details
          : `Request failed (${response.status}).`;

    throw new Error(message);
  }

  return (data || {}) as T;
}

function getErrorMessage(
  error: unknown,
) {
  const code =
    error && typeof error === "object" && "code" in error
      ? String((error as { code?: unknown }).code ?? "")
      : "";
  switch (code) {
    case "auth/popup-closed-by-user":
    case "auth/cancelled-popup-request":
      return ""; // Dismissing a provider window is not a signup failure.
    case "auth/popup-blocked":
      return "Your browser blocked the sign-in window. Allow pop-ups and try again.";
    case "auth/operation-not-allowed":
      return "This sign-in option isn't available yet. Please choose another method.";
    case "auth/unauthorized-domain":
      return "Sign-in is not configured for this website yet. Please contact support.";
    case "auth/account-exists-with-different-credential":
      return "An account already exists with that email. Sign in with your original method first.";
    case "auth/network-request-failed":
      return "The connection failed. Check your internet connection and try again.";
    case "auth/too-many-requests":
      return "Too many attempts. Please wait a little and try again.";
    default:
      break;
  }
  if (error instanceof Error) {
    const message = error.message.trim();
    const lower = message.toLowerCase();

    // Never expose raw Firestore/Firebase implementation details or console URLs
    // in the customer-facing signup UI.
    if (
      lower.includes("collection_group") ||
      lower.includes("collection group") ||
      lower.includes("requires an index") ||
      lower.includes("firebase.google.com") ||
      lower.includes("console.firebase.google.com") ||
      lower.includes("firestore")
    ) {
      return "Something went wrong while setting up your account. Please try again.";
    }

    return message ||
      "Something went wrong. Please try again.";
  }

  return "Something went wrong. Please try again.";
}

type BanticoWorkspaceContext = {
  organisationId: string;
  workspaceId: string;
};

const ORGANISATION_ID_KEY =
  "bantico.signup.organisationId";
const WORKSPACE_ID_KEY =
  "bantico.signup.workspaceId";

function cleanWorkspaceId(
  value: unknown,
) {
  return typeof value === "string"
    ? value.trim()
    : "";
}

function persistWorkspaceIds(
  ids: BanticoWorkspaceContext,
) {
  if (
    typeof window ===
    "undefined"
  ) {
    return;
  }

  try {
    window.sessionStorage.setItem(
      ORGANISATION_ID_KEY,
      ids.organisationId,
    );
    window.sessionStorage.setItem(
      WORKSPACE_ID_KEY,
      ids.workspaceId,
    );
    window.localStorage.setItem(
      "banticoOrganisationId",
      ids.organisationId,
    );
    window.localStorage.setItem(
      "organisationId",
      ids.organisationId,
    );
    window.localStorage.setItem(
      "bantico:selectedWorkspaceId",
      ids.workspaceId,
    );
    window.localStorage.setItem(
      "workspaceId",
      ids.workspaceId,
    );
  } catch {
    // Storage must never block auth routing.
  }
}

function readStoredWorkspaceIds():
  BanticoWorkspaceContext {
  if (
    typeof window ===
    "undefined"
  ) {
    return {
      organisationId: "",
      workspaceId: "",
    };
  }

  try {
    return {
      organisationId:
        window.sessionStorage
          .getItem(
            ORGANISATION_ID_KEY,
          )
          ?.trim() ||
        window.localStorage
          .getItem(
            "banticoOrganisationId",
          )
          ?.trim() ||
        window.localStorage
          .getItem(
            "organisationId",
          )
          ?.trim() ||
        "",
      workspaceId:
        window.sessionStorage
          .getItem(
            WORKSPACE_ID_KEY,
          )
          ?.trim() ||
        window.localStorage
          .getItem(
            "bantico:selectedWorkspaceId",
          )
          ?.trim() ||
        window.localStorage
          .getItem(
            "workspaceId",
          )
          ?.trim() ||
        "",
    };
  } catch {
    return {
      organisationId: "",
      workspaceId: "",
    };
  }
}

async function resolveBanticoWorkspaceContext(
  uid: string,
): Promise<BanticoWorkspaceContext> {
  const stored =
    readStoredWorkspaceIds();

  if (
    stored.organisationId &&
    stored.workspaceId
  ) {
    const storedWorkspace =
      await getDoc(
        doc(
          db,
          "Organisation",
          stored.organisationId,
          "WorkSpace",
          stored.workspaceId,
        ),
      );

    if (storedWorkspace.exists()) {
      const data = storedWorkspace.data() as Record<string, unknown>;
      let belongsToUser = data.ownerUid === uid;
      // Team members can also have access to this workspace.
      if (!belongsToUser) {
        try {
          const membership = await getDoc(
            doc(db, "Organisation", stored.organisationId, "WorkSpace", stored.workspaceId, "People", uid),
          );
          belongsToUser = membership.exists();
        } catch {
          // Do not reuse unverified IDs from a different account.
        }
      }
      if (belongsToUser) return stored;
    }
  }

  const organisations =
    await getDocs(
      firestoreQuery(
        collection(
          db,
          "Organisation",
        ),
        where(
          "ownerUid",
          "==",
          uid,
        ),
        limit(5),
      ),
    );

  const selectedWorkspaceHint =
    typeof window !==
    "undefined"
      ? (
          window.localStorage.getItem(
            "bantico:selectedWorkspaceId",
          ) ||
          window.localStorage.getItem(
            "workspaceId",
          ) ||
          ""
        ).trim()
      : "";

  for (
    const organisationDocument
    of organisations.docs
  ) {
    const organisationId =
      organisationDocument.id;
    const organisationData =
      organisationDocument.data() as
        Record<string, unknown>;
    const currentWorkspaceId =
      cleanWorkspaceId(
        organisationData.currentWorkspaceId,
      );

    const workspaceCandidates =
      Array.from(
        new Set(
          [
            selectedWorkspaceHint,
            currentWorkspaceId,
          ].filter(Boolean),
        ),
      );

    for (
      const workspaceId
      of workspaceCandidates
    ) {
      const workspaceSnapshot =
        await getDoc(
          doc(
            db,
            "Organisation",
            organisationId,
            "WorkSpace",
            workspaceId,
          ),
        );

      if (
        workspaceSnapshot.exists()
      ) {
        const result = {
          organisationId,
          workspaceId,
        };

        persistWorkspaceIds(
          result,
        );

        return result;
      }
    }

    const workspaces =
      await getDocs(
        firestoreQuery(
          collection(
            db,
            "Organisation",
            organisationId,
            "WorkSpace",
          ),
          where(
            "ownerUid",
            "==",
            uid,
          ),
          limit(5),
        ),
      );

    if (
      !workspaces.empty
    ) {
      const result = {
        organisationId,
        workspaceId:
          workspaces.docs[0].id,
      };

      persistWorkspaceIds(
        result,
      );

      return result;
    }
  }

  /*
   * IMPORTANT:
   * Do not run a global collectionGroup("People") lookup here.
   * People documents live inside a known workspace at:
   * Organisation/{organisationId}/WorkSpace/{workspaceId}/People/{uid}
   *
   * A brand-new signup has no Organisation/WorkSpace yet, so reaching this
   * point simply means onboarding still needs to create them.
   */
  throw new Error(
    "BANTICO_WORKSPACE_NOT_FOUND",
  );
}

function buildDiscoverUrl(
  uid: string,
  workspace:
    BanticoWorkspaceContext,
) {
  const params =
    new URLSearchParams({
      organisationId:
        workspace.organisationId,
      workspaceId:
        workspace.workspaceId,
      userId:
        uid,
    });

  return `/admin/dashboard?${params.toString()}`;
}

function BanticoBrandMark() {
  return (
    <div className="bt-brand" aria-label="Bantico">
      <img src="/Bantico_logo.svg" width={29} height={29} alt="" draggable={false} />
      <span>Bantico</span>
    </div>
  );
}

function ChevronMark() {
  return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6" /></svg>;
}

function BanticoPixelBlastBackground() {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const CELL = 5;          // grid step in px
    const DOT = 3;           // pixel size inside each cell (gap = CELL - DOT)
    const SCALE = 2.6;       // clouds across the width (higher = smaller clouds)
    const SPEED = 0.06;      // drift speed
    const SPLIT = 0.012;     // how far the colours split on the edges
    const FRINGE: Record<number, string> = {
      7: "#d9d9d9",  // all channels → light grey (Serus gray-400)
      4: "#f6b4d0",  // pink
      2: "#bfe8c4",  // green
      1: "#b9d8ff",  // blue
      6: "#f7dfa0",  // yellow
      3: "#b5e6ea",  // cyan
      5: "#d4c4f7",  // lavender
    };
    // 8x8 Bayer matrix → thresholds 0..1
    const B8 = [0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38,
      60, 28, 52, 20, 62, 30, 54, 22, 3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25,
      15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21].map((v) => (v + .5) / 64);
    // Small value-noise + fbm for soft cloud shapes.
    const hash = (x: number, y: number) => {
      const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
      return n - Math.floor(n);
    };
    const noise = (x: number, y: number) => {
      const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
      const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
      const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
      return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
    };
    let t = 0;
    const cloud = (x: number, y: number) => {
      const n = noise(x + t, y - t * .4) * .55 + noise(x * 2.1 - t * .7, y * 2.1 + t * .3) * .3
        + noise(x * 4.3 + t * .5, y * 4.3) * .15;
      return Math.max(0, Math.min(1, (n - .42) * 3.2));   // contrast → clear clouds and empty gaps
    };
    let w = 0, h = 0, raf = 0, last = 0;
    const resize = () => {
      w = canvas.clientWidth; h = canvas.clientHeight;
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    const draw = () => {
      ctx.clearRect(0, 0, w, h);
      const cols = Math.ceil(w / CELL), rows = Math.ceil(h / CELL);
      const paths: Record<number, Path2D> = {};
      for (let r = 0; r < rows; r++) {
        const ny = ((r * CELL) / Math.max(w, 1)) * SCALE;
        for (let c = 0; c < cols; c++) {
          const nx = ((c * CELL) / Math.max(w, 1)) * SCALE;
          const th = B8[(c & 7) + (r & 7) * 8];
          const m = (cloud(nx - SPLIT, ny) > th ? 4 : 0) | (cloud(nx, ny) > th ? 2 : 0)
            | (cloud(nx + SPLIT, ny + SPLIT) > th ? 1 : 0);
          if (!m) continue;
          (paths[m] ||= new Path2D()).rect(c * CELL, r * CELL, DOT, DOT);
        }
      }
      for (const key of Object.keys(paths)) {
        ctx.fillStyle = FRINGE[Number(key)];
        ctx.fill(paths[Number(key)]);
      }
    };
    const loop = (now: number) => {
      if (!document.hidden && now - last > 50) {          // ~20 fps is plenty
        t += SPEED * ((now - last) / 50 || 1) * .2; last = now; draw();
      }
      raf = requestAnimationFrame(loop);
    };
    resize();
    draw();
    setShown(true);
    if (!still) raf = requestAnimationFrame(loop);
    const onResize = () => { resize(); draw(); };
    window.addEventListener("resize", onResize);
    return () => { cancelAnimationFrame(raf); window.removeEventListener("resize", onResize); };
  }, []);
  return (
    <div className="bt-pixel-blast" aria-hidden="true">
      <canvas ref={ref} style={{ opacity: shown ? 1 : 0 }} />
    </div>
  );
}


export default function SignUpPage() {
  const router = useRouter();

  const auth =
    useMemo(
      () => getAuth(app),
      [],
    );

  const [step, setStep] =
    useState<
      "email" | "verify"
    >("email");

  const [email, setEmail] =
    useState("");

  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");

  const [digits, setDigits] =
    useState([
      "",
      "",
      "",
      "",
      "",
      "",
    ]);

  const [busy, setBusy] =
    useState(false);

  const [googleBusy, setGoogleBusy] =
    useState(false);

  const [lastUsedMethod, setLastUsedMethod] = useState<string | null>(null);
  useEffect(() => { try { setLastUsedMethod(window.localStorage.getItem("bantico:lastSignInMethod")); } catch { /* Optional. */ } }, []);

  // Stripe Payment Links redirect here with ?session_id=cs_…; onboarding sends it to the backend as proof of payment.
  useEffect(() => {
    try {
      const sessionId = new URLSearchParams(window.location.search).get("session_id")?.trim() || "";
      if (/^cs_(test|live)_[A-Za-z0-9]+$/.test(sessionId)) {
        window.sessionStorage.setItem("bantico.stripe.sessionId", sessionId);
        window.localStorage.setItem("bantico.stripe.sessionId", sessionId);
      }
    } catch { /* Storage must never block signup. */ }
  }, []);

  const [authResolved, setAuthResolved] =
    useState(false);

  const [error, setError] =
    useState<string | null>(
      null,
    );

  const inputRefs =
    useRef<
      Array<HTMLInputElement | null>
    >([]);

  const verifyingRef =
    useRef(false);

  const signupStartedRef =
    useRef(false);

  const signupViewedRef =
    useRef(false);

  useEffect(() => {
    let settled = false;
    let unsubscribe =
      () => {};

    unsubscribe =
      onAuthStateChanged(
        auth,
        (user) => {
          if (settled) {
            return;
          }

          settled = true;
          unsubscribe();

          if (user) {
            void (
              async () => {
                try {
                  const workspace =
                    await resolveBanticoWorkspaceContext(
                      user.uid,
                    );

                  router.replace(
                    buildDiscoverUrl(
                      user.uid,
                      workspace,
                    ),
                  );
                } catch (
                  workspaceError
                ) {
                  const message =
                    workspaceError instanceof Error
                      ? workspaceError.message
                      : "";

                  if (
                    message ===
                    "BANTICO_WORKSPACE_NOT_FOUND"
                  ) {
                    // Auth exists, but this user has not created a workspace yet.
                    // Continue the normal signup onboarding instead of querying
                    // every nested People collection in Firestore.
                    router.replace(
                      ONBOARDING_PATH,
                    );
                    return;
                  }

                  console.error(
                    "Failed to resolve workspace for authenticated signup redirect:",
                    workspaceError,
                  );

                  setAuthResolved(
                    true,
                  );
                }
              }
            )();

            return;
          }

          setAuthResolved(
            true,
          );
        },
      );

    return () => {
      settled = true;
      unsubscribe();
    };
  }, [
    auth,
    router,
  ]);

  useEffect(() => {
    if (
      !authResolved ||
      typeof window ===
      "undefined"
    ) {
      return;
    }

    window.sessionStorage.removeItem(
      "bantico_signup_progress",
    );

    if (
      !signupViewedRef.current
    ) {
      signupViewedRef.current =
        true;

      trackMixpanel(
        "Sign Up Page Viewed",
        {
          page: "/signup",
          funnel: "signup_paid_activation",
        },
      );
    }

    const storedEmail =
      window.sessionStorage.getItem(
        "bantico.signup.email",
      );

    if (storedEmail) {
      setEmail(storedEmail);
    }
  }, [authResolved]);

  const cleanEmail =
    email
      .trim()
      .toLowerCase();

  const canContinue =
    firstName.trim().length > 0 &&
    lastName.trim().length > 0 &&
    isValidEmail(cleanEmail) &&
    !busy &&
    !googleBusy;

  const enteredCode =
    digits.join("");

  function saveAuthenticatedUser(
    uid: string,
    verifiedEmail: string,
    authMethod:
      | "email"
      | "google",
    providerDisplayName?: string | null,
  ) {
    if (
      typeof window ===
      "undefined"
    ) {
      return;
    }

    window.sessionStorage.setItem(
      "bantico.signup.uid",
      uid,
    );

    window.sessionStorage.setItem(
      "bantico.signup.email",
      verifiedEmail,
    );

    window.sessionStorage.setItem(
      "bantico.signup.authMethod",
      authMethod,
    );

    let currentDraft:
      Record<string, unknown> = {};

    try {
      const storedDraft =
        window.sessionStorage.getItem(
          "bantico_signup_draft",
        );

      if (storedDraft) {
        currentDraft =
          JSON.parse(
            storedDraft,
          ) as Record<
            string,
            unknown
          >;
      }
    } catch {
      currentDraft = {};
    }

    const nameParts = (providerDisplayName ?? "").trim().split(/\s+/).filter(Boolean);
    const draftFirst = typeof currentDraft.firstName === "string" ? currentDraft.firstName : "";
    const draftLast = typeof currentDraft.lastName === "string" ? currentDraft.lastName : "";
    const resolvedFirstName = firstName.trim() || draftFirst || nameParts[0] || "";
    const resolvedLastName = lastName.trim() || draftLast || nameParts.slice(1).join(" ");
    window.sessionStorage.setItem(
      "bantico_signup_draft",
      JSON.stringify({
        ...currentDraft,
        uid,
        email: verifiedEmail,
        authMethod,
        firstName: resolvedFirstName,
        lastName: resolvedLastName,
      }),
    );
  }

  async function requestVerificationCode(
    reason:
      | "initial"
      | "resend" = "initial",
  ) {
    if (reason === "initial" && (!firstName.trim() || !lastName.trim())) {
      setError("Please enter your first and last name.");
      return;
    }
    if (
      !isValidEmail(
        cleanEmail,
      )
    ) {
      setError(
        "Please enter a valid email address.",
      );

      return;
    }

    if (busy) return;

    setBusy(true);
    setError(null);

    if (
      reason === "initial" &&
      !signupStartedRef.current
    ) {
      signupStartedRef.current =
        true;

      trackMixpanel(
        "Sign Up Started",
        {
          authMethod:
            "email",
          page: "/signup",
          funnel: "signup_paid_activation",
        },
      );
    }

    try {
      await postJson<{
        ok?: boolean;
      }>(
        REQUEST_EMAIL_CODE_URL,
        {
          email:
            cleanEmail,
        },
      );

      window.sessionStorage.setItem(
        "bantico.signup.email",
        cleanEmail,
      );

      setEmail(cleanEmail);

      trackMixpanel(
        reason === "resend"
          ? "Email Code Resent"
          : "Email Code Sent",
        {
          authMethod:
            "email",
        },
      );

      setDigits([
        "",
        "",
        "",
        "",
        "",
        "",
      ]);

      verifyingRef.current =
        false;

      setStep("verify");

      window.setTimeout(
        () =>
          inputRefs.current[
            0
          ]?.focus(),
        50,
      );
    } catch (caught) {
      setError(
        getErrorMessage(
          caught,
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  async function verifyCodeAndContinue(
    codeOverride?: string,
  ) {
    const code =
      (
        codeOverride ??
        digits.join("")
      ).trim();

    if (
      verifyingRef.current ||
      busy
    ) {
      return;
    }

    if (
      !/^\d{6}$/.test(
        code,
      )
    ) {
      setError(
        "Please enter the 6-digit code.",
      );

      return;
    }

    verifyingRef.current =
      true;

    setBusy(true);
    setError(null);

    try {
      const result =
        await postJson<{
          ok?: boolean;
          customToken?: string;
          uid?: string;
          email?: string;
        }>(
          GET_AUTH_TOKEN_URL,
          {
            email:
              cleanEmail,
            code,
          },
        );

      if (
        !result.customToken
      ) {
        throw new Error(
          "Authentication token was not returned.",
        );
      }

      /*
       * getAuthToken already created/loaded the Firebase Auth user.
       * This signs the browser into that exact Firebase account.
       */
      const credential =
        await signInWithCustomToken(
          auth,
          result.customToken,
        );

      const uid =
        credential.user.uid;

      const verifiedEmail =
        credential.user.email
          ?.trim()
          .toLowerCase() ||
        result.email
          ?.trim()
          .toLowerCase() ||
        cleanEmail;

      // Email ownership is verified by the six-digit OTP backend. Firebase
      // signs in using that backend's custom token; no password is created.
      const fullName = [firstName.trim(), lastName.trim()].filter(Boolean).join(" ");
      if (fullName) {
        try { await updateProfile(credential.user, { displayName: fullName }); }
        catch (profileError) { console.error("Could not update signup display name:", profileError); }
      }

      saveAuthenticatedUser(
        uid,
        verifiedEmail,
        "email",
      );

      identifyMixpanelUser(
        uid,
      );

      setMixpanelPeople({
        $email:
          verifiedEmail,
        authMethod:
          "email",
        signupStatus:
          "email_verified",
      });

      trackMixpanel(
        "Account Created",
        {
          authMethod:
            "email",
          userId: uid,
          page: "/signup",
          funnel: "signup_paid_activation",
        },
      );

      trackMixpanel(
        "Email Verified",
        {
          authMethod:
            "email",
          userId: uid,
        },
      );

      /*
       * Do NOT create the People Firestore document here.
       *
       * That document belongs at:
       * Organisation/{OrganisationId}/WorkSpace/{WorkSpaceId}/People/{uid}
       *
       * OrganisationId + WorkSpaceId are created later in onboarding.
       */

      router.push(
        ONBOARDING_PATH,
      );
    } catch (caught) {
      verifyingRef.current =
        false;

      setError(
        getErrorMessage(
          caught,
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  async function resendCode() {
    if (busy) return;

    verifyingRef.current =
      false;

    setDigits([
      "",
      "",
      "",
      "",
      "",
      "",
    ]);

    await requestVerificationCode("resend");
  }

  function changeEmail() {
    verifyingRef.current =
      false;

    setDigits([
      "",
      "",
      "",
      "",
      "",
      "",
    ]);

    setError(null);
    setStep("email");
  }

  function handleDigitChange(
    index: number,
    value: string,
  ) {
    const digit =
      value
        .replace(/\D/g, "")
        .slice(-1);

    const next = [
      ...digits,
    ];

    next[index] =
      digit;

    setDigits(next);
    setError(null);

    verifyingRef.current =
      false;

    if (
      digit &&
      index < 5
    ) {
      inputRefs.current[
        index + 1
      ]?.focus();
    }

    const joined =
      next.join("");

    if (
      joined.length === 6 &&
      !next.includes("") &&
      !busy
    ) {
      void verifyCodeAndContinue(
        joined,
      );
    }
  }

  function handleKeyDown(
    index: number,
    event:
      KeyboardEvent<HTMLInputElement>,
  ) {
    if (
      event.key ===
      "Backspace"
    ) {
      if (digits[index]) {
        const next = [
          ...digits,
        ];

        next[index] = "";

        setDigits(next);

        verifyingRef.current =
          false;

        return;
      }

      if (index > 0) {
        const next = [
          ...digits,
        ];

        next[
          index - 1
        ] = "";

        setDigits(next);

        inputRefs.current[
          index - 1
        ]?.focus();

        verifyingRef.current =
          false;
      }
    }

    if (
      event.key ===
        "ArrowLeft" &&
      index > 0
    ) {
      inputRefs.current[
        index - 1
      ]?.focus();
    }

    if (
      event.key ===
        "ArrowRight" &&
      index < 5
    ) {
      inputRefs.current[
        index + 1
      ]?.focus();
    }
  }

  function handlePaste(
    event:
      ClipboardEvent<HTMLInputElement>,
  ) {
    event.preventDefault();

    const pasted =
      event.clipboardData
        .getData("text")
        .replace(/\D/g, "")
        .slice(0, 6);

    if (!pasted) return;

    const next = [
      "",
      "",
      "",
      "",
      "",
      "",
    ];

    pasted
      .split("")
      .forEach(
        (
          character,
          index,
        ) => {
          next[index] =
            character;
        },
      );

    setDigits(next);
    setError(null);

    verifyingRef.current =
      false;

    const focusIndex =
      Math.min(
        Math.max(
          pasted.length -
            1,
          0,
        ),
        5,
      );

    inputRefs.current[
      focusIndex
    ]?.focus();

    if (
      pasted.length === 6 &&
      !busy
    ) {
      void verifyCodeAndContinue(
        next.join(""),
      );
    }
  }

  async function finishSocialSignUp(uid: string) {
    try {
      const workspace = await resolveBanticoWorkspaceContext(uid);
      router.replace(buildDiscoverUrl(uid, workspace));
    } catch (caught) {
      if (caught instanceof Error && caught.message === "BANTICO_WORKSPACE_NOT_FOUND") {
        router.replace(ONBOARDING_PATH);
        return;
      }
      // Don't classify a Firestore permission or connectivity error as an empty workspace.
      throw caught;
    }
  }

  async function continueWithGoogle() {
    if (busy || googleBusy) return;
    setGoogleBusy(true);
    setError(null);
    if (!signupStartedRef.current) {
      signupStartedRef.current = true;
      trackMixpanel("Sign Up Started", { authMethod: "google", page: "/signup", funnel: "signup_paid_activation" });
    }
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: "select_account" });
      const result = await signInWithPopup(auth, provider);
      const accountEmail = result.user.email?.trim().toLowerCase() ?? "";
      if (!accountEmail) throw new Error("Google didn't provide an email address. Please try a different sign-in method.");

      saveAuthenticatedUser(result.user.uid, accountEmail, "google", result.user.displayName);
      identifyMixpanelUser(result.user.uid);
      setMixpanelPeople({ $email: accountEmail, authMethod: "google", signupStatus: "email_verified" });
      const isNewUser = getAdditionalUserInfo(result)?.isNewUser ?? false;
      if (isNewUser) {
        trackMixpanel("Account Created", {
          authMethod: "google", userId: result.user.uid, page: "/signup", funnel: "signup_paid_activation",
        });
        trackMixpanel("Email Verified", { authMethod: "google", userId: result.user.uid });
      }
      try { window.localStorage.setItem("bantico:lastSignInMethod", "google"); } catch { /* Optional. */ }
      if (isNewUser) {
        router.replace(ONBOARDING_PATH);
      } else {
        await finishSocialSignUp(result.user.uid);
      }
    } catch (caught) {
      const message = getErrorMessage(caught);
      setError(message || null);
    } finally {
      setGoogleBusy(false);
    }
  }

  if (!authResolved) {
    return null;
  }

  return (
    <main className="bt-auth bt-auth-register">
      <BanticoPixelBlastBackground />
      <div className="bt-auth-stack">
        <BanticoBrandMark />
        <div className={`bt-auth-card ${step === "verify" ? "bt-verification-card" : ""}`}>
          <header className="bt-card-heading">
            <h1>{step === "email" ? "Create your account" : "Verify your email"}</h1>
            <p>{step === "email" ? "Welcome! Please fill in the details to get started." : "Enter the code we sent to your email."}</p>
          </header>

          {step === "email" ? (
            <>
              <div className="bt-social bt-social-single">
                <div className="bt-social-wrap">
                  <button type="button" className="bt-social-button" onClick={() => void continueWithGoogle()} disabled={busy || googleBusy}>
                    <GoogleIcon /><span>{googleBusy ? "Connecting…" : "Google"}</span>
                  </button>
                  {lastUsedMethod === "google" && <span className="bt-last-used">Last used</span>}
                </div>
              </div>
              <div className="bt-divider">or</div>
              <form className="bt-form bt-register-form" onSubmit={(event) => { event.preventDefault(); if (!busy && !googleBusy) void requestVerificationCode(); }}>
                <div className="bt-field-set">
                  <div className="bt-name-row">
                    <div className="bt-field">
                      <div className="bt-field-top"><label htmlFor="bt-first-name">First name</label></div>
                      <input id="bt-first-name" name="firstName" type="text" autoComplete="given-name" required
                        placeholder="First name" value={firstName} disabled={busy || googleBusy}
                        onChange={(event) => { setFirstName(event.target.value); setError(null); }} />
                    </div>
                    <div className="bt-field">
                      <div className="bt-field-top"><label htmlFor="bt-last-name">Last name</label></div>
                      <input id="bt-last-name" name="lastName" type="text" autoComplete="family-name" required
                        placeholder="Last name" value={lastName} disabled={busy || googleBusy}
                        onChange={(event) => { setLastName(event.target.value); setError(null); }} />
                    </div>
                  </div>
                  <div className="bt-field">
                    <div className="bt-field-top"><label htmlFor="bt-signup-email">Email address</label></div>
                    <input id="bt-signup-email" name="email" type="email" required inputMode="email" autoComplete="email" autoCapitalize="none" spellCheck={false}
                      placeholder="Enter your email address" value={email} disabled={busy || googleBusy}
                      onChange={(event) => { setEmail(event.target.value); setError(null); }} />
                  </div>
                </div>
                {error && <p role="alert" className="bt-auth-error">{error}</p>}
                <button className="bt-cta" type="submit" disabled={!canContinue}>
                  {busy ? "Sending code…" : "Continue"} <ChevronMark />
                </button>
              </form>
            </>
          ) : (
            <>
              <div className="bt-divider bt-verify-divider">verification code</div>
              <form className="bt-form" onSubmit={(event) => { event.preventDefault(); void verifyCodeAndContinue(); }}>
                <p className="bt-instruction">We sent a 6-digit code to <strong>{cleanEmail}</strong>.</p>
                <div className="bt-field">
                  <div className="bt-otp-field" role="group" aria-label="Six-digit verification code">
                    {digits.map((digit, index) => (
                      <input key={index} ref={(el) => { inputRefs.current[index] = el; }} value={digit}
                        onChange={(event) => handleDigitChange(index, event.target.value)} onKeyDown={(event) => handleKeyDown(index, event)} onPaste={handlePaste}
                        inputMode="numeric" pattern="[0-9]*" autoComplete={index === 0 ? "one-time-code" : "off"} maxLength={1} disabled={busy}
                        aria-label={`Verification digit ${index + 1}`} />
                    ))}
                  </div>
                </div>
                {error && <p role="alert" className="bt-auth-error">{error}</p>}
                <button className="bt-cta" type="submit" disabled={busy || enteredCode.length !== 6}>
                  {busy ? "Verifying…" : "Continue"} <ChevronMark />
                </button>
              </form>
              <div className="bt-otp-tools">
                <button type="button" onClick={changeEmail} disabled={busy}>Change email</button>
                <button type="button" onClick={() => void resendCode()} disabled={busy}>Resend code</button>
              </div>
            </>
          )}

          <p className="bt-legal">By creating an account, you agree to Bantico&apos;s <a href="https://www.bantico.com/legal/terms" target="_blank" rel="noopener noreferrer">Terms of Service</a> and acknowledge our <a href="https://www.bantico.com/legal/privacy" target="_blank" rel="noopener noreferrer">Privacy Policy</a>.</p>
        </div>
        <div className="bt-auth-footer">Already have an account? <button type="button" onClick={() => router.push("/login")}>Sign in</button></div>
        {step === "email" && (
          <aside className="bt-auth-note" role="note">
            <span className="bt-auth-note-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><path d="M12 7.6h.01"/></svg>
            </span>
            <div><strong>Use an email address you check regularly</strong><p>We'll send your verification code and important account updates here. Make sure you can receive messages at this address.</p></div>
          </aside>
        )}
      </div>
      <style>{CSS}</style>
    </main>
  );
}

const CSS = `
/* Reference sizing: the supplied Serus screenshot is displayed at ~89% browser zoom.
   Use CSS layout dimensions (400px card, 48px controls), NOT screenshot raster pixels. */
.bt-auth,.bt-auth *,.bt-auth *::before,.bt-auth *::after{box-sizing:border-box}
.bt-auth{
  --bt-violet:#b8a4f8;--bt-violet-hover:#a290e5;
  position:relative;isolation:isolate;display:flex;align-items:center;justify-content:center;
  width:100%;min-height:100vh;min-height:100dvh;padding:36px 18px;overflow:hidden;
  background:#f2f2f2;color:#171717;
  font-family:Geist,Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",Arial,sans-serif;
  -webkit-font-smoothing:antialiased;
}
.bt-pixel-blast{
  position:absolute;z-index:0;pointer-events:none;
  left:0;right:0;bottom:0;height:56%;
  overflow:hidden;opacity:.70;
  mask-image:linear-gradient(to top,#000 40%,transparent 100%);
  -webkit-mask-image:linear-gradient(to top,#000 40%,transparent 100%);
}
.bt-pixel-blast canvas{display:block;width:100%;height:100%;transition:opacity 1.5s ease}
.bt-auth-stack{
  position:relative;z-index:1;display:flex;flex-direction:column;align-items:center;
  width:400px;max-width:100%;flex-shrink:0;
}
.bt-brand{
  display:flex;align-items:center;justify-content:center;gap:8px;height:32px;
  margin-bottom:24px;color:#171717;font-size:28px;font-weight:450;
  letter-spacing:-1.4px;line-height:32px;
}
.bt-brand img{display:block;width:32px;height:32px;object-fit:contain}
.bt-auth-card{
  width:100%;min-height:510px;display:flex;flex-direction:column;
  padding:32px 39px 30px;background:#fff;
  border:1px solid #ededed;border-radius:16px 16px 9px 9px;
  box-shadow:0 1px 2px #0000000a,0 10px 36px #00000005;
}
.bt-card-heading{text-align:center;min-height:48px}
.bt-card-heading h1{
  margin:0;font-family:inherit;font-size:17px;font-weight:650;
  line-height:25px;letter-spacing:-.18px;color:#171717;
}
.bt-card-heading p{
  margin:1px 0 0;font-size:13px;font-weight:400;line-height:21px;color:#666;
}
.bt-social{display:flex;flex-direction:column;gap:9px;margin-top:26px;width:100%}
.bt-social-wrap{position:relative;width:100%}
.bt-social-button{
  display:flex;width:100%;height:48px;min-height:48px;align-items:center;
  justify-content:center;gap:10px;padding:0 16px;border:1px solid #d9d9d9;
  border-radius:9999px;background:#fff;color:#171717;font-family:inherit;
  font-size:14px;font-weight:500;line-height:20px;white-space:nowrap;cursor:pointer;
  transition:background .18s,border-color .18s,transform .18s;
}
.bt-social-button:hover:not(:disabled){background:#fafafa;border-color:#bcbcbc}
.bt-social-button:active:not(:disabled){transform:scale(.992)}
.bt-social-button svg{display:block;flex:none}
.bt-last-used{
  position:absolute;z-index:1;top:-11px;right:-9px;background:#fff;
  border:1px solid #d9d9d9;border-radius:999px;padding:2px 7px;
  color:#666;font-size:11px;line-height:14px;white-space:nowrap;
}
.bt-divider{
  display:flex;align-items:center;justify-content:center;gap:15px;
  margin-top:24px;height:20px;color:#737373;
  font-size:13px;line-height:20px;text-transform:lowercase;
}
.bt-divider::before,.bt-divider::after{content:"";height:1px;flex:1;background:#ebebeb}
.bt-form{margin-top:28px;display:flex;flex-direction:column;width:100%}
.bt-field{display:flex;flex-direction:column;width:100%}
.bt-field-top{
  display:flex;align-items:center;justify-content:space-between;
  gap:8px;min-height:16px;margin-bottom:6px;
}
.bt-field label{color:#262626;font-size:13px;font-weight:600;line-height:16px}
.bt-field input{
  display:block;width:100%;height:40px;min-height:40px;
  border:1.5px solid #d9d9d9;border-radius:8px;padding:0 12px;background:#fff;
  color:#171717;font:400 14px Geist,Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",Arial,sans-serif;
  outline:none;box-shadow:0 0 0 1px #00000004;
  transition:border-color .17s,box-shadow .17s;
}
.bt-field input::placeholder{color:#8f8f8f;opacity:1}
.bt-field input:focus{border-color:#a290e5;box-shadow:0 0 0 3px #b8a4f826}
.bt-field input:disabled{cursor:not-allowed}
.bt-text-link{
  border:0;background:none;padding:0;color:#8b7bd2;text-decoration:none;
  font:500 12px Geist,Inter,sans-serif;cursor:pointer;
}
.bt-text-link:hover{text-decoration:underline;text-underline-offset:2px}
.bt-cta{
  margin-top:31px;display:flex;align-items:center;justify-content:center;gap:8px;
  width:100%;height:48px;min-height:48px;border:0;border-radius:9999px;
  background:var(--bt-violet);color:#171717;font-family:inherit;
  font-size:17px;font-weight:500;line-height:24px;cursor:pointer;
  transition:background .17s,transform .17s;
}
.bt-cta:hover:not(:disabled){background:var(--bt-violet-hover)}
.bt-cta:active:not(:disabled){transform:scale(.992)}
.bt-auth button:disabled{opacity:1;cursor:not-allowed}
.bt-auth button:focus-visible,.bt-auth a:focus-visible{
  outline:2px solid #8b7bd2;outline-offset:3px;
}
.bt-auth-error{margin:8px 0 -8px;color:#cb2a2f;font-size:12px;line-height:17px;overflow-wrap:anywhere}
.bt-legal{
  margin:25px -1px 0;text-align:center;color:#737373;
  font-size:11px;line-height:15px;font-weight:400;
}
.bt-legal a{color:#333;text-decoration:underline;text-underline-offset:2px;font-weight:550}
.bt-auth-footer{
  display:flex;align-items:center;justify-content:center;gap:4px;
  width:100%;height:50px;min-height:50px;margin-top:-1px;
  border:1px solid #e1e1e1;border-top:1px solid #ededed;
  border-radius:0 0 16px 16px;background:#f1f1f1;
  color:#707070;font-size:13px;line-height:20px;
  box-shadow:0 2px 2px #0000000e;
}
.bt-auth-footer a,.bt-auth-footer button{
  appearance:none;border:0;background:transparent;padding:0;color:#8b7bd2;
  text-decoration:none;cursor:pointer;font-family:inherit;font-size:13px;font-weight:500;
}
.bt-auth-footer a:hover,.bt-auth-footer button:hover{text-decoration:underline}
.bt-otp-field{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:8px}
.bt-field .bt-otp-field input{
  width:100%;min-width:0;height:48px;min-height:48px;padding:0;
  border-radius:8px;text-align:center;font-size:20px;
}
.bt-otp-tools{display:flex;align-items:center;justify-content:space-between;width:100%;margin-top:17px}
.bt-otp-tools button{
  border:0;background:transparent;padding:0;color:#8b7bd2;
  font:500 12px Geist,Inter,sans-serif;cursor:pointer;
}
.bt-otp-tools button:hover{text-decoration:underline}
.bt-instruction{margin:0 0 12px;color:#666;font-size:12px;line-height:18px;overflow-wrap:anywhere}
@media(max-width:450px){
  .bt-auth{padding:24px 14px}
  .bt-auth-stack{width:100%;max-width:400px}
  .bt-auth-card{padding-left:clamp(22px,6vw,39px);padding-right:clamp(22px,6vw,39px)}
}
@media(max-height:720px){.bt-auth{align-items:flex-start;overflow-y:auto}.bt-auth-stack{margin:auto 0}}
@media(prefers-reduced-motion:reduce){.bt-pixel-blast canvas{transition:none}}
/* Registration is intentionally taller than the login card. Its reference is
   app.serus.ai/register, NOT app.serus.ai/login. */
.bt-auth-register{padding:24px 16px;overflow-x:hidden;overflow-y:auto}
.bt-auth-register .bt-auth-card{min-height:565px;padding-top:32px;padding-bottom:27px}
.bt-auth-register .bt-social-single{display:grid;grid-template-columns:1fr;gap:8px;margin-top:28px}
.bt-auth-register .bt-social-button{height:48px;min-height:48px;gap:9px;padding:0 10px;font-size:14px}
.bt-auth-register .bt-divider{margin-top:20px}
.bt-auth-register .bt-register-form{margin-top:27px}
.bt-field-set{display:flex;flex-direction:column;gap:26px}
.bt-name-row{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
.bt-name-row>.bt-field{min-width:0}
.bt-auth-register .bt-cta{margin-top:31px}
.bt-auth-register .bt-legal{margin-top:25px}
.bt-auth-register .bt-auth-note{
  display:flex;align-items:flex-start;gap:12px;
  width:100%;margin-top:16px;padding:16px 17px;
  background:#fafafa;border-radius:16px;color:#171717;
  font-size:13px;line-height:19px;
}
.bt-auth-note-icon{flex:none;display:grid;place-items:center;margin-top:1px}
.bt-auth-note strong{display:block;margin:0;font-size:14px;font-weight:550;line-height:19px}
.bt-auth-note p{margin:6px 0 0;font-size:12px;line-height:16px;color:#666}
.bt-auth-register .bt-verification-card{min-height:510px}
.bt-auth-register .bt-verify-divider{margin-top:55px}
@media(max-width:450px){
  .bt-auth-register{padding:24px 14px}
  .bt-auth-register .bt-auth-card{padding:28px 24px 26px}
  .bt-name-row{gap:10px}
  .bt-auth-register .bt-auth-note{padding:15px 14px}
}
@media(max-height:950px){.bt-auth-register{align-items:flex-start}}

`;