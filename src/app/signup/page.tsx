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
  GoogleAuthProvider,
  signInWithCustomToken,
  signInWithPopup,
} from "firebase/auth";

import { app } from "@/lib/firebaseClient";
import {
  identifyMixpanelUser,
  setMixpanelPeople,
  trackMixpanel,
} from "@/components/analytics/MixpanelAnalytics";

const REQUEST_EMAIL_CODE_URL =
  process.env.NEXT_PUBLIC_REQUEST_EMAIL_CODE_URL ||
  "https://requestemailcode-d75swaux4a-ey.a.run.app";

const GET_AUTH_TOKEN_URL =
  process.env.NEXT_PUBLIC_GET_AUTH_TOKEN_URL ||
  "https://getauthtoken-d75swaux4a-ey.a.run.app";

const SHOWCASES = [
  {
    title:
      "Find businesses that need your services",
    description:
      "Search by location and industry. Bantico finds companies with outdated websites, poor SEO, and clear opportunities to improve.",
  },
  {
    title:
      "See exactly why they are a good prospect",
    description:
      "Each opportunity includes website and SEO evidence you can use to explain the problem and show how your service can help.",
  },
  {
    title:
      "Turn opportunities into new clients",
    description:
      "Bantico personalizes and sends the outreach for you, then notifies you when a business wants to learn more.",
  },
];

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

    </button>
  );
}

function ShowcasePanel() {
  const [active, setActive] =
    useState(0);

  const [paused, setPaused] =
    useState(false);

  useEffect(() => {
    window.sessionStorage.removeItem("bantico_signup_progress");
    if (paused) return;

    const interval =
      window.setInterval(() => {
        setActive(
          (current) =>
            (current + 1) %
            SHOWCASES.length,
        );
      }, 7000);

    return () =>
      window.clearInterval(
        interval,
      );
  }, [paused]);

  return (
    <aside className="hidden h-screen shrink-0 items-center justify-end p-8 lg:flex">
      <div
        className="relative h-full w-[450px] overflow-hidden rounded-xl bg-black"
        onMouseEnter={() =>
          setPaused(true)
        }
        onMouseLeave={() =>
          setPaused(false)
        }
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
          <source
            src="/vecteezy_abstract-ethereal-liquid-fluid-gradient-soft-waves_80847932 (1).mp4"
            type="video/mp4"
          />
        </video>

        <div className="absolute inset-0 bg-gradient-to-t from-black via-black/15 to-transparent" />

        <div className="absolute inset-x-0 top-8 z-10 flex justify-center">
          <span className="text-[7px] font-semibold tracking-[0.42em] text-white/85">
            CLIENT ACQUISITION
          </span>
        </div>

        <div className="absolute bottom-12 left-8 right-8 z-10 text-white">
          <div
            key={
              SHOWCASES[active]
                .title
            }
            className="animate-[signupSlideText_500ms_ease-out]"
          >
            <h2 className="text-[18px] font-semibold leading-6 tracking-[-0.015em]">
              {
                SHOWCASES[active]
                  .title
              }
            </h2>

            <p className="mt-2 max-w-[350px] text-[13px] leading-[1.45] text-white/80">
              {
                SHOWCASES[active]
                  .description
              }
            </p>
          </div>
        </div>

        <div className="absolute bottom-4 left-0 right-0 z-10 flex justify-center gap-2">
          {SHOWCASES.map(
            (item, index) => (
              <button
                key={item.title}
                type="button"
                aria-label={`Show slide ${
                  index + 1
                }`}
                onClick={() =>
                  setActive(index)
                }
                className={`h-2 rounded-full transition-all duration-300 ${
                  index === active
                    ? "w-9 bg-white"
                    : "w-3 bg-neutral-400 hover:bg-neutral-300"
                }`}
              />
            ),
          )}
        </div>
      </div>
    </aside>
  );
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
  if (error instanceof Error) {
    return error.message;
  }

  return "Something went wrong. Please try again.";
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
    if (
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
        "Signup Viewed",
        {
          page: "/signup",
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
  }, []);

  const cleanEmail =
    email
      .trim()
      .toLowerCase();

  const canContinue =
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

    window.sessionStorage.setItem(
      "bantico_signup_draft",
      JSON.stringify({
        ...currentDraft,
        uid,
        email:
          verifiedEmail,
        authMethod,
      }),
    );
  }

  async function requestVerificationCode(
    reason:
      | "initial"
      | "resend" = "initial",
  ) {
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
        "Signup Started",
        {
          authMethod:
            "email",
          page: "/signup",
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
        "/signup/owner",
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

  async function continueWithGoogle() {
    if (
      busy ||
      googleBusy
    ) {
      return;
    }

    setGoogleBusy(true);
    setError(null);

    if (
      !signupStartedRef.current
    ) {
      signupStartedRef.current =
        true;

      trackMixpanel(
        "Signup Started",
        {
          authMethod:
            "google",
          page: "/signup",
        },
      );
    }

    try {
      const provider =
        new GoogleAuthProvider();

      provider.setCustomParameters({
        prompt:
          "select_account",
      });

      const credential =
        await signInWithPopup(
          auth,
          provider,
        );

      const googleEmail =
        credential.user.email
          ?.trim()
          .toLowerCase();

      if (!googleEmail) {
        throw new Error(
          "Google did not return an email address.",
        );
      }

      saveAuthenticatedUser(
        credential.user.uid,
        googleEmail,
        "google",
      );

      identifyMixpanelUser(
        credential.user.uid,
      );

      setMixpanelPeople({
        $email:
          googleEmail,
        authMethod:
          "google",
        signupStatus:
          "email_verified",
      });

      trackMixpanel(
        "Email Verified",
        {
          authMethod:
            "google",
          userId:
            credential.user.uid,
        },
      );

      /*
       * Same rule for Google:
       * the People document is created later when OrganisationId
       * and WorkSpaceId exist.
       */

      router.push(
        "/signup/owner",
      );
    } catch (caught) {
      setError(
        getErrorMessage(
          caught,
        ),
      );
    } finally {
      setGoogleBusy(false);
    }
  }

  return (
    <div className="relative h-screen overflow-hidden bg-white text-[#414141]">
      <div className="flex h-screen overflow-hidden bg-white">
        <div className="flex min-w-0 flex-grow flex-col overflow-hidden">
          <div className="shrink-0 bg-white px-8 pt-8">
            <BanticoWordmark />
          </div>

          <div className="min-h-0 flex-1 overflow-hidden px-8">
            <div className="mx-auto flex min-h-full w-full max-w-sm flex-col items-center justify-center py-8">
              <div className="w-full">
                <h1 className="mb-8 text-left text-2xl font-semibold tracking-[-0.025em] text-[#414141]">
                  {step ===
                  "email"
                    ? "Sign Up"
                    : "Check your email"}
                </h1>

                {step ===
                "email" ? (
                  <>
                    <form
                      className="w-full space-y-6"
                      onSubmit={(
                        event,
                      ) => {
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
                          required
                          autoComplete="email"
                          placeholder="user@company.com"
                          value={
                            email
                          }
                          disabled={
                            busy ||
                            googleBusy
                          }
                          onChange={(
                            event,
                          ) => {
                            setEmail(
                              event
                                .target
                                .value,
                            );

                            setError(
                              null,
                            );
                          }}
                          className="h-[38px] w-full rounded-md border border-[#d9dddb] bg-white px-3 text-[13px] text-[#414141] outline-none transition duration-200 placeholder:text-[#adb1af] hover:border-[#c2c0f9] focus:border-[#c2c0f9] focus:ring-1 focus:ring-[#7A74FF]/15 disabled:cursor-not-allowed disabled:bg-[#fafafa]"
                        />
                      </div>

                      <button
                        type="submit"
                        disabled={
                          !canContinue
                        }
                        className="flex h-[36px] w-full items-center justify-center rounded-md bg-[#7A74FF] text-[12px] font-semibold text-white transition duration-200 hover:bg-[#6B64F5] focus:outline-none disabled:cursor-not-allowed disabled:bg-[#c2c0f9]"
                      >
                        {busy
                          ? "Sending..."
                          : "Continue"}
                      </button>
                    </form>

                    <div className="relative my-6 h-px w-full">
                      <div className="absolute inset-0 flex items-center">
                        <div className="w-full border-t border-[#e4e6e5]" />
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        void continueWithGoogle()
                      }
                      disabled={
                        busy ||
                        googleBusy
                      }
                      className="flex h-[36px] w-full items-center justify-center rounded-md border border-[#e2e4e3] bg-white px-3 text-[12px] font-medium text-[#414141] transition duration-200 hover:bg-[#fafafa] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <span className="mr-2">
                        <GoogleIcon />
                      </span>

                      {googleBusy
                        ? "Connecting..."
                        : "Continue with Google"}
                    </button>
                  </>
                ) : (
                  <div className="w-full">
                    <p className="text-[13px] leading-5 text-[#666a68]">
                      Enter the
                      6-digit
                      verification
                      code sent to{" "}
                      <span className="font-medium text-[#414141]">
                        {
                          cleanEmail
                        }
                      </span>
                      .
                    </p>

                    <div className="mt-6 grid grid-cols-6 gap-2">
                      {digits.map(
                        (
                          digit,
                          index,
                        ) => (
                          <input
                            key={
                              index
                            }
                            ref={(
                              element,
                            ) => {
                              inputRefs.current[
                                index
                              ] =
                                element;
                            }}
                            value={
                              digit
                            }
                            onChange={(
                              event,
                            ) =>
                              handleDigitChange(
                                index,
                                event
                                  .target
                                  .value,
                              )
                            }
                            onKeyDown={(
                              event,
                            ) =>
                              handleKeyDown(
                                index,
                                event,
                              )
                            }
                            onPaste={
                              handlePaste
                            }
                            inputMode="numeric"
                            autoComplete={
                              index ===
                              0
                                ? "one-time-code"
                                : "off"
                            }
                            maxLength={
                              1
                            }
                            disabled={
                              busy
                            }
                            aria-label={`Verification digit ${
                              index +
                              1
                            }`}
                            className="h-[44px] min-w-0 rounded-md border border-[#d9dddb] bg-white text-center text-[18px] font-semibold text-[#414141] outline-none transition hover:border-[#c2c0f9] focus:border-[#7A74FF] focus:ring-1 focus:ring-[#7A74FF]/15 disabled:opacity-50"
                          />
                        ),
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        void verifyCodeAndContinue()
                      }
                      disabled={
                        busy ||
                        enteredCode
                          .length !==
                          6
                      }
                      className="mt-6 flex h-[36px] w-full items-center justify-center rounded-md bg-[#7A74FF] text-[12px] font-semibold text-white transition duration-200 hover:bg-[#6B64F5] disabled:cursor-not-allowed disabled:bg-[#c2c0f9]"
                    >
                      {busy
                        ? "Verifying..."
                        : "Continue"}
                    </button>

                    <div className="mt-5 flex items-center justify-between text-[12px]">
                      <button
                        type="button"
                        onClick={
                          changeEmail
                        }
                        disabled={
                          busy
                        }
                        className="text-[#666a68] transition hover:text-[#414141] disabled:opacity-50"
                      >
                        Change email
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          void resendCode()
                        }
                        disabled={
                          busy
                        }
                        className="font-medium text-[#7A74FF] transition hover:text-[#6B64F5] disabled:opacity-50"
                      >
                        Resend code
                      </button>
                    </div>
                  </div>
                )}

                <div
                  className={`grid transition-all duration-300 ease-out ${
                    error
                      ? "mt-4 grid-rows-[1fr]"
                      : "grid-rows-[0fr]"
                  }`}
                >
                  <div className="overflow-hidden">
                    <p className="text-center text-[12px] leading-5 text-red-500">
                      {error}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <footer className="flex w-full shrink-0 flex-col items-center justify-between gap-5 px-8 pb-8 pt-4 text-[12px] text-[#777b79] lg:flex-row">
            <div>
              Already have an account?{" "}

              <button
                type="button"
                onClick={() =>
                  router.push(
                    "/login",
                  )
                }
                className="text-[#7A74FF] transition hover:text-[#6B64F5]"
              >
                Log In
              </button>
            </div>

            <div className="flex items-center gap-5">
              <button
                type="button"
                className="transition hover:text-[#414141]"
              >
                Privacy
              </button>

              <button
                type="button"
                className="transition hover:text-[#414141]"
              >
                Terms
              </button>

              <button
                type="button"
                className="transition hover:text-[#414141]"
              >
                Learn
              </button>
            </div>
          </footer>
        </div>

        <ShowcasePanel />
      </div>

      <style jsx global>{`
        @keyframes signupSlideText {
          from {
            opacity: 0;
            transform: translateY(
              8px
            );
          }

          to {
            opacity: 1;
            transform: translateY(
              0
            );
          }
        }
      `}</style>
    </div>
  );
}