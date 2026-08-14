"use client";

import {
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
} from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  GoogleAuthProvider,
  getAuth,
  signInWithCustomToken,
  signInWithPopup,
} from "firebase/auth";
import { collection, doc, getDoc, getDocs } from "firebase/firestore";
import axios from "axios";

import { app, db } from "../../lib/firebaseClient";

const REQUEST_LOGIN_EMAIL_CODE_URL =
  process.env.NEXT_PUBLIC_REQUEST_LOGIN_EMAIL_CODE_URL;
const GET_LOGIN_AUTH_TOKEN_URL =
  process.env.NEXT_PUBLIC_GET_LOGIN_AUTH_TOKEN_URL;

const BRAND_COLOR = "#7A74FF";
const BRAND_COLOR_HOVER = "#6B64F5";

const SHOWCASE_SLIDES = [
  {
    image: "/bantico-login-1.jpg",
    title: "Know exactly which leads are warm",
    description:
      "See when known leads visit your website, return, open pricing, or show buying intent after outreach.",
  },
  {
    image: "/bantico-login-2.jpg",
    title: "Follow up at the right moment",
    description:
      "Bantico helps your team prioritize the leads already showing interest instead of chasing every contact equally.",
  },
  {
    image: "/bantico-login-3.jpg",
    title: "Turn silent interest into pipeline",
    description:
      "A lead may not reply immediately. Their website activity can still tell you when the opportunity is heating up.",
  },
] as const;

type WorkspaceMembership = {
  id: string;
  businessId: string;
  ownerUid: string;
  role: string;
  status: string;
  accessScope: string;
  projectIds: string[];
  defaultProjectId: string;
};

type InviteContext = {
  isTeamInvite: boolean;
  businessId: string;
  inviteId: string;
  token: string;
  nextUrl: string;
};

function isValidEmail(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

function safeString(value: unknown) {
  return String(value ?? "").trim();
}

function getAxiosError(error: unknown): string {
  if (axios.isAxiosError(error)) {
    const data = error.response?.data as
      | { error?: string; message?: string }
      | undefined;

    return (
      data?.error ||
      data?.message ||
      error.message ||
      "Something went wrong."
    );
  }

  if (error instanceof Error) return error.message;
  return "Something went wrong.";
}

function normalizeInternalPath(value: string | null) {
  const path = safeString(value);

  if (!path || !path.startsWith("/") || path.startsWith("//")) {
    return "";
  }

  return path;
}

function getInviteContextFromNext(nextValue: string): InviteContext {
  const cleanNext = normalizeInternalPath(nextValue);

  if (!cleanNext) {
    return {
      isTeamInvite: false,
      businessId: "",
      inviteId: "",
      token: "",
      nextUrl: "",
    };
  }

  try {
    const url = new URL(cleanNext, "https://app.bantico.com");
    const parts = url.pathname.split("/").filter(Boolean);
    const inviteIndex = parts.findIndex(
      (part, index) => part === "invite" && parts[index - 1] === "team",
    );

    if (inviteIndex === -1) {
      return {
        isTeamInvite: false,
        businessId: "",
        inviteId: "",
        token: "",
        nextUrl: cleanNext,
      };
    }

    const businessId = safeString(parts[inviteIndex + 1]);
    const inviteId = safeString(parts[inviteIndex + 2]);
    const token = safeString(url.searchParams.get("token"));

    return {
      isTeamInvite: Boolean(businessId && inviteId && token),
      businessId,
      inviteId,
      token,
      nextUrl: `${url.pathname}${url.search}`,
    };
  } catch {
    return {
      isTeamInvite: false,
      businessId: "",
      inviteId: "",
      token: "",
      nextUrl: cleanNext,
    };
  }
}

function buildUrl(path: string, params: Record<string, string>) {
  const searchParams = new URLSearchParams();

  Object.entries(params).forEach(([key, value]) => {
    if (safeString(value)) {
      searchParams.set(key, safeString(value));
    }
  });

  const query = searchParams.toString();
  return query ? `${path}?${query}` : path;
}

function isActiveStatus(value: unknown) {
  const status = safeString(value || "active").toLowerCase();

  return (
    status !== "inactive" && status !== "deleted" && status !== "removed"
  );
}

async function getOwnerWorkspace(
  uid: string,
): Promise<WorkspaceMembership | null> {
  const businessSnap = await getDoc(doc(db, "businesses", uid));

  if (!businessSnap.exists()) return null;

  const data = businessSnap.data() as any;

  if (!isActiveStatus(data.status)) return null;

  const projectIds = Array.isArray(data.projectIds)
    ? data.projectIds.map(String)
    : [];

  const defaultProjectId =
    safeString(data.currentProjectId) ||
    safeString(data.lastConnectedProjectId) ||
    safeString(data.lastStripeProjectId) ||
    safeString(data.lastStripeSyncProjectId) ||
    safeString(data.onboarding?.currentProjectId) ||
    (projectIds[0] ? String(projectIds[0]) : "");

  return {
    id: uid,
    businessId: uid,
    ownerUid: uid,
    role: "owner",
    status: safeString(data.status || "active"),
    accessScope: "all_projects",
    projectIds: [],
    defaultProjectId,
  };
}

async function getFirstWorkspaceMembership(
  uid: string,
): Promise<WorkspaceMembership | null> {
  const snap = await getDocs(
    collection(db, "users", uid, "WorkspaceMemberships"),
  );

  const memberships = snap.docs
    .map((membershipDoc) => {
      const data = membershipDoc.data() as any;
      const businessId = safeString(
        data.businessId || data.ownerUid || membershipDoc.id,
      );
      const ownerUid = safeString(
        data.ownerUid || data.businessId || membershipDoc.id,
      );

      return {
        id: membershipDoc.id,
        businessId,
        ownerUid,
        role: safeString(data.role || "member"),
        status: safeString(data.status || "active"),
        accessScope: safeString(data.accessScope || "all_projects"),
        projectIds: Array.isArray(data.projectIds)
          ? data.projectIds.map(String)
          : [],
        defaultProjectId:
          safeString(data.defaultProjectId) ||
          safeString(data.currentProjectId) ||
          (Array.isArray(data.projectIds) && data.projectIds[0]
            ? String(data.projectIds[0])
            : ""),
      } satisfies WorkspaceMembership;
    })
    .filter(
      (membership) =>
        membership.businessId && isActiveStatus(membership.status),
    );

  return memberships[0] || null;
}

function GoogleIcon() {
  return (
    <svg
      aria-hidden="true"
      className="h-4 w-4"
      viewBox="0 0 2444 2501"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <g clipPath="url(#google-clip)">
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
      </g>
      <defs>
        <clipPath id="google-clip">
          <rect
            width="2443"
            height="2500"
            fill="white"
            transform="translate(0.989746 0.525391)"
          />
        </clipPath>
      </defs>
    </svg>
  );
}

function LoginFallback() {
  return (
    <div className="flex h-screen w-screen items-center justify-center bg-white text-sm text-zinc-500">
      Loading...
    </div>
  );
}

function LoginPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [step, setStep] = useState<"email" | "verify" | "check_inbox">("email");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [digits, setDigits] = useState<string[]>([
    "",
    "",
    "",
    "",
    "",
    "",
  ]);
  const [activeShowcase, setActiveShowcase] = useState(0);

  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const verifyingRef = useRef(false);

  const auth = useMemo(() => getAuth(app), []);
  const googleProvider = useMemo(() => new GoogleAuthProvider(), []);
  const hasEmailInput = email.trim().length > 0;

  const nextPath = useMemo(
    () => normalizeInternalPath(searchParams.get("next")),
    [searchParams],
  );
  const inviteContext = useMemo(
    () => getInviteContextFromNext(nextPath),
    [nextPath],
  );
  const isTeamInviteLogin = inviteContext.isTeamInvite;

  const loginHint = useMemo(
    () =>
      safeString(
        searchParams.get("login_hint") ||
          searchParams.get("email"),
      ).toLowerCase(),
    [searchParams],
  );

  useEffect(() => {
    if (
      isTeamInviteLogin &&
      loginHint &&
      isValidEmail(loginHint)
    ) {
      setEmail((current) => current || loginHint);
    }
  }, [isTeamInviteLogin, loginHint]);

  const signupHref = nextPath
    ? `/signup?next=${encodeURIComponent(nextPath)}`
    : "/signup";

  useEffect(() => {
    const interval = window.setInterval(() => {
      setActiveShowcase(
        (current) => (current + 1) % SHOWCASE_SLIDES.length,
      );
    }, 7000);

    return () => window.clearInterval(interval);
  }, []);

  async function routeAfterLogin(uid: string) {
    if (isTeamInviteLogin && inviteContext.nextUrl) {
      router.replace(inviteContext.nextUrl);
      return;
    }

    if (nextPath && !isTeamInviteLogin) {
      router.replace(nextPath);
      return;
    }

    const ownerWorkspace = await getOwnerWorkspace(uid);

    if (ownerWorkspace) {
      router.replace(
        buildUrl("/dashboard", {
          workspaceId: ownerWorkspace.businessId,
          projectId: ownerWorkspace.defaultProjectId,
        }),
      );
      return;
    }

    const membership = await getFirstWorkspaceMembership(uid);

    if (membership) {
      router.replace(
        buildUrl("/dashboard", {
          workspaceId: membership.businessId,
          projectId: membership.defaultProjectId,
        }),
      );
      return;
    }

    router.replace("/dashboard");
  }

  async function requestLoginCode() {
    const cleanEmail = email.trim().toLowerCase();

    if (!isValidEmail(cleanEmail)) {
      setErr("Please enter a valid email address.");
      return;
    }

    if (!REQUEST_LOGIN_EMAIL_CODE_URL) {
      setErr("Missing login email code URL.");
      return;
    }

    if (nextPath.startsWith("/team/invite/") && !isTeamInviteLogin) {
      setErr("Invite link is missing required details.");
      return;
    }

    setBusy(true);
    setErr(null);
    verifyingRef.current = false;

    try {
      await axios.post(
        REQUEST_LOGIN_EMAIL_CODE_URL,
        {
          email: cleanEmail,
          authContext: isTeamInviteLogin ? "team_invite" : "login",
          businessId: inviteContext.businessId || undefined,
          ownerUid: inviteContext.businessId || undefined,
          inviteId: inviteContext.inviteId || undefined,
          token: inviteContext.token || undefined,
          next: isTeamInviteLogin ? inviteContext.nextUrl : undefined,
        },
        {
          headers: {
            "Content-Type": "application/json",
          },
        },
      );

      setEmail(cleanEmail);
      setDigits(["", "", "", "", "", ""]);

      if (isTeamInviteLogin) {
        setStep("check_inbox");
      } else {
        setStep("verify");
        window.setTimeout(() => inputRefs.current[0]?.focus(), 50);
      }
    } catch (error: unknown) {
      setErr(getAxiosError(error));
    } finally {
      setBusy(false);
    }
  }

  async function continueWithGoogle() {
    if (busy) return;

    setBusy(true);
    setErr(null);

    try {
      googleProvider.setCustomParameters({
        prompt: "select_account",
        ...(isTeamInviteLogin && (loginHint || email.trim())
          ? { login_hint: loginHint || email.trim().toLowerCase() }
          : {}),
      });
      const credential = await signInWithPopup(auth, googleProvider);
      await routeAfterLogin(credential.user.uid);
    } catch (error: unknown) {
      setErr(getAxiosError(error));
    } finally {
      setBusy(false);
    }
  }

  async function verifyCodeAndContinue(codeOverride?: string) {
    const enteredCode = (codeOverride ?? digits.join("")).trim();
    const cleanEmail = email.trim().toLowerCase();

    if (verifyingRef.current) return;

    if (!/^\d{6}$/.test(enteredCode)) {
      setErr("Please enter the 6-digit code.");
      return;
    }

    if (!GET_LOGIN_AUTH_TOKEN_URL) {
      setErr("Missing login auth token URL.");
      return;
    }

    if (nextPath.startsWith("/team/invite/") && !isTeamInviteLogin) {
      setErr("Invite link is missing required details.");
      return;
    }

    verifyingRef.current = true;
    setBusy(true);
    setErr(null);

    try {
      const response = await axios.post(
        GET_LOGIN_AUTH_TOKEN_URL,
        {
          email: cleanEmail,
          code: enteredCode,
          authContext: isTeamInviteLogin ? "team_invite" : "login",
          businessId: inviteContext.businessId || undefined,
          ownerUid: inviteContext.businessId || undefined,
          inviteId: inviteContext.inviteId || undefined,
          token: inviteContext.token || undefined,
        },
        {
          headers: {
            "Content-Type": "application/json",
          },
        },
      );

      const credential = await signInWithCustomToken(
        auth,
        response.data.customToken,
      );

      await routeAfterLogin(credential.user.uid);
    } catch (error: unknown) {
      setErr(getAxiosError(error));
      verifyingRef.current = false;
    } finally {
      setBusy(false);
    }
  }

  async function resendCode() {
    if (busy) return;

    verifyingRef.current = false;
    setDigits(["", "", "", "", "", ""]);
    await requestLoginCode();
  }

  function handleDigitChange(index: number, value: string) {
    const onlyDigit = value.replace(/\D/g, "").slice(-1);
    const nextDigits = [...digits];

    nextDigits[index] = onlyDigit;
    setDigits(nextDigits);
    setErr(null);

    if (onlyDigit && index < 5) {
      inputRefs.current[index + 1]?.focus();
    }

    const joined = nextDigits.join("");

    if (
      joined.length === 6 &&
      !nextDigits.includes("") &&
      !busy &&
      !verifyingRef.current
    ) {
      void verifyCodeAndContinue(joined);
    }
  }

  function handleKeyDown(
    index: number,
    event: KeyboardEvent<HTMLInputElement>,
  ) {
    if (event.key === "Backspace") {
      if (digits[index]) {
        const nextDigits = [...digits];
        nextDigits[index] = "";
        setDigits(nextDigits);
        verifyingRef.current = false;
        return;
      }

      if (index > 0) {
        inputRefs.current[index - 1]?.focus();

        const nextDigits = [...digits];
        nextDigits[index - 1] = "";
        setDigits(nextDigits);
        verifyingRef.current = false;
      }
    }

    if (event.key === "ArrowLeft" && index > 0) {
      inputRefs.current[index - 1]?.focus();
    }

    if (event.key === "ArrowRight" && index < 5) {
      inputRefs.current[index + 1]?.focus();
    }
  }

  function handlePaste(event: ClipboardEvent<HTMLInputElement>) {
    event.preventDefault();

    const pasted = event.clipboardData
      .getData("text")
      .replace(/\D/g, "")
      .slice(0, 6);

    if (!pasted) return;

    const nextDigits = ["", "", "", "", "", ""];

    pasted.split("").forEach((character, index) => {
      nextDigits[index] = character;
    });

    setDigits(nextDigits);
    setErr(null);
    verifyingRef.current = false;

    inputRefs.current[
      Math.min(Math.max(pasted.length - 1, 0), 5)
    ]?.focus();

    if (pasted.length === 6 && !busy) {
      void verifyCodeAndContinue(nextDigits.join(""));
    }
  }

  if (isTeamInviteLogin && step === "check_inbox") {
    const invitedEmail = email.trim().toLowerCase();

    return (
      <main
        className="relative min-h-screen bg-[#fbfbfb] text-[#252525]"
        style={{
          fontFamily:
            '"Inter",-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif',
        }}
      >
        <header className="flex h-[56px] items-center justify-between px-4">
          <button
            type="button"
            onClick={() => router.push("/")}
            className="flex h-7 w-7 items-center justify-center rounded-md outline-none"
            aria-label="Bantico"
          >
            <img
              src="/Bantico_logo.svg"
              alt=""
              className="h-[18px] w-[18px] object-contain"
              draggable={false}
            />
          </button>

          <div className="flex items-center gap-3 text-[12px] text-black/50">
            <span>{invitedEmail}</span>
            <button
              type="button"
              onClick={() => {
                setStep("email");
                setErr(null);
              }}
              className="font-medium text-black/65 transition hover:text-black"
            >
              Log out
            </button>
          </div>
        </header>

        <div className="flex min-h-[calc(100vh-112px)] items-center justify-center px-5 pb-24">
          <div className="w-full max-w-[428px]">
            <h1 className="text-[21px] font-[500] tracking-[-0.025em] text-[#262626]">
              Check your inbox
            </h1>

            <p className="mt-1 max-w-[390px] text-[14px] leading-[1.4] text-black/48">
              To continue, head over to your inbox and click on the verification
              link we just sent you.
            </p>

            {err ? (
              <p
                aria-live="polite"
                className="mt-4 rounded-md bg-red-50 px-3 py-2 text-[12px] leading-5 text-red-600"
              >
                {err}
              </p>
            ) : null}

            <div className="mt-6 flex flex-col gap-2.5">
              <a
                href="https://mail.google.com/"
                target="_blank"
                rel="noopener noreferrer"
                className="flex h-[40px] items-center justify-center rounded-[6px] border border-black/[0.09] bg-white text-[14px] font-[500] text-[#252525] shadow-[0_1px_2px_rgba(0,0,0,0.02)] transition hover:bg-black/[0.015]"
              >
                Open Gmail
              </a>

              <a
                href="https://outlook.live.com/mail/"
                target="_blank"
                rel="noopener noreferrer"
                className="flex h-[40px] items-center justify-center rounded-[6px] border border-black/[0.09] bg-white text-[14px] font-[500] text-[#252525] shadow-[0_1px_2px_rgba(0,0,0,0.02)] transition hover:bg-black/[0.015]"
              >
                Open Outlook
              </a>
            </div>

            <div className="mt-5 text-center">
              <button
                type="button"
                onClick={() => void resendCode()}
                disabled={busy}
                className="text-[14px] font-[450] text-black/45 transition hover:text-black/70 disabled:cursor-default disabled:opacity-40"
              >
                {busy ? "Sending…" : "Resend email"}
              </button>
            </div>
          </div>
        </div>

        <footer className="absolute inset-x-0 bottom-5 flex items-center justify-center gap-8 text-[11px] text-black/40">
          <a
            href="https://bantico.com/terms"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-black/60"
          >
            Terms
          </a>
          <a
            href="https://bantico.com/privacy"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-black/60"
          >
            Privacy
          </a>
          <a
            href="https://bantico.com"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-black/60"
          >
            Support
          </a>
        </footer>
      </main>
    );
  }

  return (
    <main className="flex min-h-screen bg-white text-[#34343A]">
      <section className="flex min-h-screen min-w-0 flex-1 flex-col px-6 py-6 sm:px-8 sm:py-8">
        <button
          type="button"
          onClick={() => router.push("/")}
          className="flex w-fit items-center gap-2.5 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-[#7A74FF]/35"
          aria-label="Go to Bantico home"
        >
          <img
            src="/Bantico_logo.svg"
            alt=""
            className="h-7 w-7 object-contain"
            draggable={false}
          />
          <span className="text-[20px] font-semibold tracking-[-0.04em] text-[#303038]">
            Bantico
          </span>
        </button>

        <div className="flex flex-1 items-center justify-center py-12">
          <div className="w-full max-w-[360px]">
            <div
              className="w-full"
              style={{
                opacity: 1,
                filter: "blur(0px)",
                transform: "none",
              }}
            >
              <h1 className="mb-8 text-left text-[24px] font-semibold tracking-[-0.035em] text-[#37373D]">
                {step === "email" ? "Log In" : "Check your email"}
              </h1>

              {step === "email" ? (
                <div className="w-full">
                  <div className="w-full">
                    <label
                      htmlFor="email"
                      className="mb-2 block text-left text-[13px] font-medium text-[#66666D]"
                    >
                      Your work email
                    </label>

                    <input
                      id="email"
                      type="email"
                      value={email}
                      onChange={(event) => {
                        setEmail(event.target.value);
                        setErr(null);
                      }}
                      onKeyDown={(event) => {
                        if (
                          event.key === "Enter" &&
                          !busy &&
                          hasEmailInput
                        ) {
                          void requestLoginCode();
                        }
                      }}
                      placeholder="user@company.com"
                      autoComplete="email"
                      autoFocus
                      disabled={busy}
                      className="h-[42px] w-full rounded-[7px] border border-[#E2E2E7] bg-white px-3 text-[13px] text-[#34343A] outline-none transition placeholder:text-[#B1B1B7] hover:border-[#7A74FF]/55 focus:border-[#7A74FF] focus:ring-2 focus:ring-[#7A74FF]/10 disabled:cursor-not-allowed disabled:bg-[#FAFAFB]"
                    />
                  </div>

                  <p className="mt-3 text-[12px] leading-5 text-[#7A7A81]">
                    {isTeamInviteLogin
                      ? "Use the email address that received the invitation. We’ll send you a secure login link."
                      : "We will send you a secure 6-digit login code."}
                  </p>

                  {err ? (
                    <p
                      aria-live="polite"
                      className="mt-3 text-[12px] leading-5 text-rose-600"
                    >
                      {err}
                    </p>
                  ) : null}

                  <button
                    type="button"
                    onClick={() => void requestLoginCode()}
                    disabled={busy || !hasEmailInput}
                    className="mt-5 flex h-[42px] w-full items-center justify-center rounded-[7px] px-3 text-[13px] font-semibold text-white outline-none transition active:scale-[0.995] disabled:cursor-not-allowed disabled:opacity-45"
                    style={{
                      backgroundColor: BRAND_COLOR,
                    }}
                    onMouseEnter={(event) => {
                      if (!event.currentTarget.disabled) {
                        event.currentTarget.style.backgroundColor =
                          BRAND_COLOR_HOVER;
                      }
                    }}
                    onMouseLeave={(event) => {
                      event.currentTarget.style.backgroundColor = BRAND_COLOR;
                    }}
                  >
                    {busy
                      ? isTeamInviteLogin
                        ? "Sending email..."
                        : "Sending code..."
                      : "Log In"}
                  </button>

                  <>
                    <div className="relative my-6 h-px w-full">
                      <div className="absolute inset-0 flex items-center">
                        <div className="w-full border-t border-[#E7E7EA]" />
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => void continueWithGoogle()}
                      disabled={busy}
                      className="flex h-[42px] w-full items-center justify-center rounded-[7px] border border-[#E2E2E7] bg-white px-3 text-[13px] font-medium text-[#44444B] outline-none transition hover:bg-[#FAFAFB] focus-visible:border-[#7A74FF]/60 focus-visible:ring-2 focus-visible:ring-[#7A74FF]/10 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <span className="mr-2">
                        <GoogleIcon />
                      </span>
                      Continue with Google
                    </button>
                  </>
                </div>
              ) : (
                <div className="w-full">
                  <p className="text-[13px] leading-5 text-[#67676E]">
                    Enter the 6-digit code sent to{" "}
                    <span className="font-semibold text-[#3E3E45]">
                      {email.trim().toLowerCase()}
                    </span>
                    .
                  </p>

                  <div className="mt-6 grid grid-cols-6 gap-2">
                    {digits.map((digit, index) => (
                      <input
                        key={index}
                        ref={(element) => {
                          inputRefs.current[index] = element;
                        }}
                        value={digit}
                        onChange={(event) =>
                          handleDigitChange(index, event.target.value)
                        }
                        onKeyDown={(event) => handleKeyDown(index, event)}
                        onPaste={handlePaste}
                        inputMode="numeric"
                        autoComplete={index === 0 ? "one-time-code" : "off"}
                        maxLength={1}
                        disabled={busy}
                        className="h-12 min-w-0 rounded-[7px] border border-[#E2E2E7] bg-white text-center text-[18px] font-semibold text-[#34343A] outline-none transition hover:border-[#7A74FF]/55 focus:border-[#7A74FF] focus:ring-2 focus:ring-[#7A74FF]/10 disabled:cursor-not-allowed disabled:bg-[#FAFAFB] disabled:opacity-70"
                        aria-label={`Digit ${index + 1}`}
                      />
                    ))}
                  </div>

                  {err ? (
                    <p
                      aria-live="polite"
                      className="mt-3 text-[12px] leading-5 text-rose-600"
                    >
                      {err}
                    </p>
                  ) : null}

                  <button
                    type="button"
                    onClick={() => void verifyCodeAndContinue()}
                    disabled={busy || digits.join("").length !== 6}
                    className="mt-5 flex h-[42px] w-full items-center justify-center rounded-[7px] px-3 text-[13px] font-semibold text-white outline-none transition active:scale-[0.995] disabled:cursor-not-allowed disabled:opacity-45"
                    style={{
                      backgroundColor: BRAND_COLOR,
                    }}
                    onMouseEnter={(event) => {
                      if (!event.currentTarget.disabled) {
                        event.currentTarget.style.backgroundColor =
                          BRAND_COLOR_HOVER;
                      }
                    }}
                    onMouseLeave={(event) => {
                      event.currentTarget.style.backgroundColor = BRAND_COLOR;
                    }}
                  >
                    {busy ? "Verifying..." : "Verify and continue"}
                  </button>

                  <div className="mt-5 flex items-center justify-between text-[12px]">
                    <button
                      type="button"
                      onClick={() => {
                        if (busy) return;

                        verifyingRef.current = false;
                        setStep("email");
                        setDigits(["", "", "", "", "", ""]);
                        setErr(null);
                      }}
                      disabled={busy}
                      className="font-medium text-[#6A6A71] transition hover:text-[#7A74FF] disabled:opacity-50"
                    >
                      Change email
                    </button>

                    <button
                      type="button"
                      onClick={() => void resendCode()}
                      disabled={busy}
                      className="font-medium text-[#7A74FF] transition hover:text-[#6B64F5] disabled:opacity-50"
                    >
                      Resend code
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        <footer className="mt-auto flex flex-col gap-4 text-[12px] sm:flex-row sm:items-center sm:justify-between">
          {!isTeamInviteLogin ? (
            <p className="text-[#7A7A81]">
              No account?{" "}
              <button
                type="button"
                onClick={() => router.push(signupHref)}
                className="font-medium text-[#7A74FF] transition hover:text-[#6B64F5]"
              >
                Sign up
              </button>
            </p>
          ) : (
            <span />
          )}

          <nav className="flex items-center gap-4">
            <a
              href="https://bantico.com/privacy"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#7A7A81] transition hover:text-[#3F3F46]"
            >
              Privacy
            </a>
            <a
              href="https://bantico.com/terms"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#7A7A81] transition hover:text-[#3F3F46]"
            >
              Terms
            </a>
            <a
              href="https://bantico.com"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#7A7A81] transition hover:text-[#3F3F46]"
            >
              Learn
            </a>
          </nav>
        </footer>
      </section>

      <aside className="hidden min-h-screen items-stretch justify-end p-8 pl-0 lg:flex">
        <div className="relative w-[450px] overflow-hidden rounded-[14px] bg-[#17142D] shadow-[0_16px_50px_rgba(26,22,67,0.14)]">
          <div
            className="absolute inset-0"
            style={{
              background:
                "radial-gradient(circle at 20% 12%, rgba(255,255,255,0.28), transparent 31%), radial-gradient(circle at 78% 35%, rgba(189,184,255,0.35), transparent 26%), linear-gradient(145deg, #4E48CE 0%, #7A74FF 45%, #2B275F 100%)",
            }}
          />

          <div className="absolute -left-16 top-24 h-56 w-56 rounded-full border border-white/10" />
          <div className="absolute -right-20 top-[34%] h-72 w-72 rounded-full border border-white/10" />
          <div className="absolute bottom-24 left-[18%] h-36 w-36 rounded-full bg-white/5 blur-2xl" />

          {SHOWCASE_SLIDES.map((slide, index) => (
            <div
              key={slide.image}
              className="absolute inset-0 transition-opacity duration-700"
              style={{
                opacity: activeShowcase === index ? 1 : 0,
                zIndex: activeShowcase === index ? 1 : 0,
              }}
            >
              <img
                src={slide.image}
                alt=""
                className="h-full w-full object-cover"
                draggable={false}
                onError={(event) => {
                  event.currentTarget.style.display = "none";
                }}
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black via-black/15 to-black/5" />
            </div>
          ))}

          <div className="absolute inset-x-0 top-8 z-10 flex items-center justify-center">
            <div className="flex items-center gap-2.5 text-white">
              <div className="flex h-8 w-8 items-center justify-center rounded-[9px] bg-white/15 backdrop-blur-sm">
                <img
                  src="/Bantico_logo.svg"
                  alt=""
                  className="h-5 w-5 brightness-0 invert"
                  draggable={false}
                />
              </div>
              <span className="text-[24px] font-semibold tracking-[-0.045em]">
                Bantico
              </span>
            </div>
          </div>

          <div className="absolute inset-x-0 bottom-0 z-10 px-8 pb-14 pt-28">
            <div
              key={activeShowcase}
              className="animate-[fadeIn_450ms_ease-out] text-white"
            >
              <h2 className="max-w-[330px] text-[20px] font-semibold leading-[1.2] tracking-[-0.025em]">
                {SHOWCASE_SLIDES[activeShowcase].title}
              </h2>
              <p className="mt-3 max-w-[350px] text-[13px] leading-[1.55] text-white/78">
                {SHOWCASE_SLIDES[activeShowcase].description}
              </p>
            </div>
          </div>

          <div className="absolute inset-x-0 bottom-5 z-20 flex items-center justify-center gap-2">
            {SHOWCASE_SLIDES.map((slide, index) => (
              <button
                key={slide.title}
                type="button"
                onClick={() => setActiveShowcase(index)}
                className={`h-2 rounded-full transition-all duration-300 ${
                  activeShowcase === index
                    ? "w-8 bg-white"
                    : "w-2 bg-white/45 hover:bg-white/70"
                }`}
                aria-label={`Show slide ${index + 1}`}
              />
            ))}
          </div>
        </div>
      </aside>
    </main>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<LoginFallback />}>
      <LoginPageContent />
    </Suspense>
  );
}