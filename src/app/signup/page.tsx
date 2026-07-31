"use client";

import {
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
  GoogleAuthProvider,
  signInWithCustomToken,
  signInWithPopup,
} from "firebase/auth";
import axios from "axios";

import { app } from "@/lib/firebaseClient";

const REQUEST_EMAIL_CODE_URL = process.env.NEXT_PUBLIC_REQUEST_EMAIL_CODE_URL;
const GET_AUTH_TOKEN_URL = process.env.NEXT_PUBLIC_GET_AUTH_TOKEN_URL;

type Showcase = {
  title: string;
  description: string;
};

const SHOWCASES: Showcase[] = [
  {
    title: "Find businesses that need your services",
    description:
      "Search by location and industry. Bantico finds companies with outdated websites, poor SEO, and clear opportunities to improve.",
  },
  {
    title: "See exactly why they are a good prospect",
    description:
      "Each opportunity includes website and SEO evidence you can use to explain the problem and show how your service can help.",
  },
  {
    title: "Turn opportunities into new clients",
    description:
      "Bantico personalizes and sends the outreach for you, then notifies you when a business wants to learn more.",
  },
];

function isValidEmail(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

function getRequestEmailCodeUrl(): string {
  if (!REQUEST_EMAIL_CODE_URL) {
    throw new Error(
      "Missing public env var: NEXT_PUBLIC_REQUEST_EMAIL_CODE_URL",
    );
  }

  return REQUEST_EMAIL_CODE_URL;
}

function getAuthTokenUrl(): string {
  if (!GET_AUTH_TOKEN_URL) {
    throw new Error("Missing public env var: NEXT_PUBLIC_GET_AUTH_TOKEN_URL");
  }

  return GET_AUTH_TOKEN_URL;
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

  if (error instanceof Error) {
    return error.message;
  }

  return "Something went wrong.";
}

function getFirebaseError(error: unknown): string {
  if (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof (error as { code?: unknown }).code === "string"
  ) {
    const code = (error as { code: string }).code;

    if (code === "auth/popup-closed-by-user") {
      return "The sign-in popup was closed before finishing.";
    }

    if (code === "auth/account-exists-with-different-credential") {
      return "An account already exists with a different sign-in method.";
    }

    if (code === "auth/cancelled-popup-request") {
      return "Another sign-in popup is already open.";
    }

    if (code === "auth/popup-blocked") {
      return "Your browser blocked the popup. Please allow popups and try again.";
    }

    if (code === "auth/operation-not-allowed") {
      return "This sign-in provider is not enabled in Firebase yet.";
    }
  }

  if (error instanceof Error) {
    return error.message;
  }

  return "Something went wrong.";
}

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

function BanticoWordmark() {
  return (
    <button
      type="button"
      aria-label="Bantico home"
      className="inline-flex items-center gap-2.5"
    >
      <img
        src="/Bantico_logo.svg"
        alt=""
        className="h-7 w-7 object-contain"
        draggable={false}
      />
      <span className="text-[19px] font-bold tracking-[-0.035em] text-[#2f3437]">
        Bantico
      </span>
    </button>
  );
}

function ShowcasePanel() {
  const [active, setActive] = useState(0);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (paused) return;

    const interval = window.setInterval(() => {
      setActive((current) => (current + 1) % SHOWCASES.length);
    }, 7000);

    return () => window.clearInterval(interval);
  }, [paused]);

  return (
    <aside className="hidden min-h-0 shrink-0 items-stretch justify-end p-8 pl-0 lg:flex">
      <div
        className="relative h-full w-[450px] overflow-hidden rounded-xl bg-black"
        onMouseEnter={() => setPaused(true)}
        onMouseLeave={() => setPaused(false)}
      >
        <video
          className="absolute inset-0 h-full w-full object-cover"
          autoPlay
          muted
          loop
          playsInline
          preload="auto"
          aria-hidden="true"
        >
          <source src="/vecteezy_abstract-ethereal-liquid-fluid-gradient-soft-waves_80847932 (1).mp4" type="video/mp4" />
        </video>

        <div className="absolute inset-0 bg-gradient-to-t from-black via-black/15 to-transparent" />

        <div className="absolute inset-x-0 top-8 z-10 flex justify-center">
          <div className="flex flex-col items-center text-white">
 

            <span className="mt-1 text-[7px] font-semibold tracking-[0.42em] text-white/85">
              CLIENT ACQUISITION
            </span>
          </div>
        </div>

        <div className="absolute bottom-12 left-8 right-8 z-10 text-white">
          <div
            key={SHOWCASES[active].title}
            className="animate-[signupSlideText_500ms_ease-out]"
          >
            <h2 className="text-[18px] font-semibold leading-6 tracking-[-0.015em]">
              {SHOWCASES[active].title}
            </h2>
            <p className="mt-2 max-w-[350px] text-[13px] leading-[1.45] text-white/80">
              {SHOWCASES[active].description}
            </p>
          </div>
        </div>

        <div className="absolute bottom-4 left-0 right-0 z-10 flex justify-center gap-2">
          {SHOWCASES.map((showcase, index) => (
            <button
              key={showcase.title}
              type="button"
              aria-label={`Show slide ${index + 1}`}
              onClick={() => setActive(index)}
              className={`h-2 rounded-full transition-all duration-300 ${
                index === active
                  ? "w-9 bg-white"
                  : "w-3 bg-neutral-400 hover:bg-neutral-300"
              }`}
            />
          ))}
        </div>
      </div>
    </aside>
  );
}

export default function SignUpPage() {
  const router = useRouter();

  const [step, setStep] = useState<"email" | "verify">("email");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [oauthBusy, setOauthBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [digits, setDigits] = useState<string[]>(["", "", "", "", "", ""]);

  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const verifyingRef = useRef(false);
  const auth = useMemo(() => getAuth(app), []);
  const cleanEmail = email.trim().toLowerCase();
  const isAnyBusy = busy || oauthBusy;
  const canContinue = isValidEmail(email) && !isAnyBusy;

  async function signInWithGoogle() {
    setErr(null);
    setOauthBusy(true);

    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: "select_account" });

      const result = await signInWithPopup(auth, provider);
      const signedInEmail = result.user.email?.trim().toLowerCase() || "";

      window.bantico?.track("signup", {
        userId: result.user.uid,
        email: signedInEmail,
        provider: "google",
      });

      router.push("/signup/add-businessname");
    } catch (error: unknown) {
      setErr(getFirebaseError(error));
    } finally {
      setOauthBusy(false);
    }
  }

  async function requestVerificationCode() {
    if (!isValidEmail(cleanEmail)) {
      setErr("Please enter a valid email address.");
      return;
    }

    setBusy(true);
    setErr(null);
    verifyingRef.current = false;

    try {
      await axios.post(
        getRequestEmailCodeUrl(),
        { email: cleanEmail },
        { headers: { "Content-Type": "application/json" } },
      );

      setEmail(cleanEmail);
      setStep("verify");
      setDigits(["", "", "", "", "", ""]);
      window.setTimeout(() => inputRefs.current[0]?.focus(), 50);

      window.bantico?.track("signup_started", { email: cleanEmail });
    } catch (error: unknown) {
      setErr(getAxiosError(error));
    } finally {
      setBusy(false);
    }
  }

  async function verifyCodeAndContinue(codeOverride?: string) {
    const enteredCode = (codeOverride ?? digits.join("")).trim();

    if (verifyingRef.current) return;

    if (!/^\d{6}$/.test(enteredCode)) {
      setErr("Please enter the 6-digit code.");
      return;
    }

    verifyingRef.current = true;
    setBusy(true);
    setErr(null);

    try {
      const response = await axios.post(
        getAuthTokenUrl(),
        { email: cleanEmail, code: enteredCode },
        { headers: { "Content-Type": "application/json" } },
      );

      const customToken = response?.data?.customToken as string | undefined;
      if (!customToken) throw new Error("Missing custom token.");

      await signInWithCustomToken(auth, customToken);

      window.bantico?.track("signup", {
        userId: auth.currentUser?.uid,
        email: cleanEmail,
        provider: "email_code",
      });

      router.push("/signup/onboarding");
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
    await requestVerificationCode();
  }

  function handleDigitChange(index: number, value: string) {
    const onlyDigit = value.replace(/\D/g, "").slice(-1);
    const next = [...digits];

    next[index] = onlyDigit;
    setDigits(next);
    setErr(null);

    if (onlyDigit && index < 5) {
      inputRefs.current[index + 1]?.focus();
    }

    const joined = next.join("");

    if (
      joined.length === 6 &&
      !next.includes("") &&
      !busy &&
      !verifyingRef.current
    ) {
      void verifyCodeAndContinue(joined);
    }
  }

  function handleKeyDown(index: number, event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Backspace") {
      if (digits[index]) {
        const next = [...digits];
        next[index] = "";
        setDigits(next);
        verifyingRef.current = false;
        return;
      }

      if (index > 0) {
        inputRefs.current[index - 1]?.focus();
        const next = [...digits];
        next[index - 1] = "";
        setDigits(next);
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

    const next = ["", "", "", "", "", ""];
    pasted.split("").forEach((character, index) => {
      next[index] = character;
    });

    setDigits(next);
    setErr(null);
    verifyingRef.current = false;

    const focusIndex = Math.min(Math.max(pasted.length - 1, 0), 5);
    inputRefs.current[focusIndex]?.focus();

    if (pasted.length === 6 && !busy && !verifyingRef.current) {
      void verifyCodeAndContinue(next.join(""));
    }
  }

  return (
    <div className="flex min-h-screen bg-white font-sans text-[#414141]">
      <div className="flex min-w-0 flex-1 flex-col p-6 sm:p-8">
        <div className="flex items-center justify-start">
          <BanticoWordmark />
        </div>

        <div className="mx-auto flex w-full max-w-sm flex-1 flex-col items-center justify-center py-10">
          <div className="w-full">
            <h1 className="mb-8 text-left text-2xl font-semibold tracking-[-0.025em] text-[#414141]">
              {step === "email" ? "Sign Up" : "Check your email"}
            </h1>

            {step === "email" ? (
              <>
                <form
                  className="w-full space-y-6"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void requestVerificationCode();
                  }}
                >
                  <div className="w-full">
                    <label
                      htmlFor="email"
                      className="mb-2 block text-left text-[13px] font-normal text-[#666a68]"
                    >
                      Your work email
                    </label>
                    <input
                      id="email"
                      type="email"
                      autoComplete="email"
                      placeholder="user@company.com"
                      value={email}
                      disabled={isAnyBusy}
                      onChange={(event) => {
                        setEmail(event.target.value);
                        setErr(null);
                      }}
                      className="h-[38px] w-full rounded-md border border-[#d9dddb] bg-white px-3 text-[13px] text-[#414141] outline-none transition duration-200 placeholder:text-[#adb1af] hover:border-[#c2c0f9] focus:border-[#c2c0f9] focus:ring-1 focus:ring-[#50c985]/15 disabled:cursor-not-allowed disabled:bg-[#fafafa]"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={!canContinue}
                    className="flex h-[36px] w-full items-center justify-center rounded-md bg-[#7A74FF] text-[12px] font-semibold text-white transition duration-200 hover:bg-[#c2c0f9] focus:outline-none disabled:cursor-not-allowed disabled:bg-[#c2c0f9]"
                  >
                    {busy ? "Sending..." : "Continue"}
                  </button>
                </form>

                <div className="relative my-6 h-px w-full">
                  <div className="absolute inset-0 flex items-center">
                    <div className="w-full border-t border-[#e4e6e5]" />
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => void signInWithGoogle()}
                  disabled={isAnyBusy}
                  className="flex h-[36px] w-full items-center justify-center rounded-md border border-[#e2e4e3] bg-white px-3 text-[12px] font-medium text-[#414141] transition duration-200 hover:bg-[#fafafa] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <span className="mr-2">
                    <GoogleIcon />
                  </span>
                  {oauthBusy ? "Connecting..." : "Continue with Google"}
                </button>
              </>
            ) : (
              <div className="w-full">
                <p className="text-[13px] leading-5 text-[#666a68]">
                  Enter the 6-digit verification code sent to{" "}
                  <span className="font-medium text-[#414141]">{cleanEmail}</span>.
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
                      aria-label={`Verification digit ${index + 1}`}
                      className="h-[44px] min-w-0 rounded-md border border-[#d9dddb] bg-white text-center text-[18px] font-semibold text-[#414141] outline-none transition hover:border-[#a09bfc] focus:border-[#a09bfc] focus:ring-1 focus:ring-[#50c985]/15 disabled:opacity-50"
                    />
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => void verifyCodeAndContinue()}
                  disabled={busy || digits.join("").length !== 6}
                  className="mt-6 flex h-[36px] w-full items-center justify-center rounded-md bg-[#7A74FF] text-[12px] font-semibold text-white transition duration-200 hover:bg-[#a09bfc] disabled:cursor-not-allowed disabled:bg-[#a09bfc]"
                >
                  {busy ? "Verifying..." : "Continue"}
                </button>

                <div className="mt-5 flex items-center justify-between text-[12px]">
                  <button
                    type="button"
                    onClick={() => {
                      setStep("email");
                      setDigits(["", "", "", "", "", ""]);
                      setErr(null);
                      verifyingRef.current = false;
                    }}
                    className="text-[#666a68] transition hover:text-[#414141]"
                  >
                    Change email
                  </button>

                  <button
                    type="button"
                    onClick={() => void resendCode()}
                    disabled={busy}
                    className="font-medium text-[#7A74FF] transition hover:text-[#918bfc] disabled:opacity-50"
                  >
                    Resend code
                  </button>
                </div>
              </div>
            )}

            <div
              className={`grid transition-all duration-300 ease-out ${
                err ? "mt-4 grid-rows-[1fr]" : "grid-rows-[0fr]"
              }`}
            >
              <div className="overflow-hidden">
                <p className="text-center text-[12px] leading-5 text-red-500">
                  {err}
                </p>
              </div>
            </div>
          </div>
        </div>

        <footer className="mt-8 flex w-full flex-col items-center justify-between gap-5 text-[12px] text-[#777b79] sm:flex-row">
          <div className="text-left">
            Already have an account?{" "}
            <button
              type="button"
              onClick={() => router.push("/login")}
              className="text-[#7A74FF] transition hover:text-[#a7a3ff]"
            >
              Log In
            </button>
          </div>

          <div className="flex gap-4">
            <a
              href="/privacy"
              className="transition hover:text-[#414141]"
            >
              Privacy
            </a>
            <a href="/terms" className="transition hover:text-[#414141]">
              Terms
            </a>
            <a href="/learn" className="transition hover:text-[#414141]">
              Learn
            </a>
          </div>
        </footer>
      </div>

      <ShowcasePanel />

      <style jsx global>{`
        @keyframes signupSlideText {
          from {
            opacity: 0;
            transform: translateY(8px);
          }
          to {
            opacity: 1;
            transform: translateY(0);
          }
        }
      `}</style>
    </div>
  );
}