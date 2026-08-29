"use client";

import React, {
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  getAuth,
  onAuthStateChanged,
  signInWithCustomToken,
  signOut,
  type User,
} from "firebase/auth";
import {
  doc,
  serverTimestamp,
  setDoc,
} from "firebase/firestore";
import {
  getDownloadURL,
  getStorage,
  ref as storageRef,
  uploadBytes,
} from "firebase/storage";
import {
  ChevronDown,
  Image as ImageIcon,
  Upload,
  X,
} from "lucide-react";
import Avatar from "boring-avatars";

import {
  app,
  db,
} from "@/lib/firebaseClient";
import {
  identifyMixpanelUser,
  setMixpanelPeople,
  trackMixpanel,
} from "@/components/analytics/MixpanelAnalytics";

const GET_LOGIN_AUTH_TOKEN_URL =
  process.env.NEXT_PUBLIC_GET_LOGIN_AUTH_TOKEN_URL ||
  "https://getloginauthtoken-d75swaux4a-ey.a.run.app";

const ACCEPT_TEAM_INVITE_URL =
  process.env.NEXT_PUBLIC_ACCEPT_TEAM_INVITE_URL ||
  "https://acceptteaminvite-d75swaux4a-ey.a.run.app";

const TEAM_IMAGE_KEY =
  "bantico.teamSignup.profileImage";

const BORING_AVATAR_SEEDS = [
  "Amelia",
  "Maya",
  "Mary",
  "Margaret",
] as const;

const BORING_AVATAR_PALETTES = [
  ["#7c7adc", "#ed0b65", "#5191c2", "#fcae11", "#b58dbf"],
  ["#ff4746", "#e8da5e", "#92b55f", "#487d76", "#4b4452"],
  ["#ffc52c", "#fb0c06", "#fb0c06", "#fcae11", "#77477e"],
  ["#fa3419", "#f3e1b6", "#7cbc9a", "#23998e", "#1d5e69"],
  ["#fb6f24", "#8ca315", "#5191c1", "#1e6495", "#0a4b75"],
  ["#fb6f24", "#1552a2", "#5191c1", "#1e6495", "#0a4b75"],
] as const;

const AVATAR_OPTIONS =
  BORING_AVATAR_PALETTES.flatMap(
    (colors, paletteIndex) =>
      BORING_AVATAR_SEEDS.map(
        (seed) => ({
          id: `palette-${paletteIndex + 1}-${seed.toLowerCase()}`,
          seed,
          colors: [...colors],
        }),
      ),
  );

const PROFESSIONAL_ROLE_OPTIONS = [
  {
    value: "FOUNDER_STARTUP_LEADER",
    label: "Founder",
  },
  {
    value: "SALES_ONLY",
    label: "Sales & Growth",
  },
  {
    value: "MARKETING_BRAND",
    label: "Marketing & Brand",
  },
  {
    value: "PARTNERSHIPS_BIZDEV",
    label: "Partnerships & BizDev",
  },
  {
    value: "PRODUCT_ENGINEERING",
    label: "Product & Engineering",
  },
  {
    value: "CUSTOMER_SUCCESS",
    label: "Customer Success",
  },
  {
    value: "OPERATIONS",
    label: "Operations",
  },
  {
    value: "OTHER",
    label: "Other",
  },
] as const;

type ProfessionalRole =
  (typeof PROFESSIONAL_ROLE_OPTIONS)[number]["value"];

type AvatarOptionId =
  (typeof AVATAR_OPTIONS)[number]["id"];

type InviteRole =
  | "admin"
  | "member"
  | "client";

type InviteContext = {
  organisationId: string;
  workspaceId: string;
  inviteId: string;
  token: string;
};

type InviteData = InviteContext & {
  email: string;
};

function clean(value: unknown) {
  return String(value ?? "").trim();
}

function normalizeEmail(value: unknown) {
  return clean(value).toLowerCase();
}

function parseInviteNext(
  next: string,
): InviteContext | null {
  try {
    const url =
      new URL(
        next,
        "https://app.bantico.com",
      );

    const parts =
      url.pathname
        .split("/")
        .filter(Boolean);

    if (
      parts[0] !== "team" ||
      parts[1] !== "invite"
    ) {
      return null;
    }

    const workspaceId =
      clean(parts[2]);

    const inviteId =
      clean(parts[3]);

    const organisationId =
      clean(
        url.searchParams.get(
          "organisationId",
        ),
      );

    const token =
      clean(
        url.searchParams.get(
          "token",
        ),
      );

    if (
      !organisationId ||
      !workspaceId ||
      !inviteId ||
      !token
    ) {
      return null;
    }

    return {
      organisationId,
      workspaceId,
      inviteId,
      token,
    };
  } catch {
    return null;
  }
}


async function acceptTeamInviteForUser(
  user: User,
  invite: InviteData,
) {
  const idToken =
    await user.getIdToken(true);

  const response =
    await fetch(
      ACCEPT_TEAM_INVITE_URL,
      {
        method: "POST",
        headers: {
          "Content-Type":
            "application/json",
          Authorization:
            `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          organisationId:
            invite.organisationId,
          workspaceId:
            invite.workspaceId,
          businessId:
            invite.workspaceId,
          inviteId:
            invite.inviteId,
          token:
            invite.token,
          inviteToken:
            invite.token,
        }),
      },
    );

  const result =
    await response
      .json()
      .catch(
        () => null,
      );

  if (!response.ok) {
    throw new Error(
      result?.error ||
        result?.message ||
        "Could not accept this workspace invitation.",
    );
  }

  return result;
}

function persistInviteWorkspaceContext(
  invite: InviteData,
) {
  try {
    /*
     * Team-invite onboarding must never inherit owner-signup state
     * from a different account/workspace in the same browser.
     * Clear the owner signup draft/context first, then persist the
     * workspace from the verified invite below.
     */
    window.sessionStorage.removeItem(
      "bantico_signup_draft",
    );

    window.sessionStorage.removeItem(
      "bantico.signup.ownerProfileImage",
    );

    window.sessionStorage.removeItem(
      "bantico_signup_progress",
    );

    window.sessionStorage.removeItem(
      "bantico.signup.uid",
    );

    window.sessionStorage.removeItem(
      "bantico.signup.email",
    );

    window.sessionStorage.removeItem(
      "bantico.signup.authMethod",
    );

    window.sessionStorage.removeItem(
      "bantico.signup.organisationId",
    );

    window.sessionStorage.removeItem(
      "bantico.signup.workspaceId",
    );

    window.localStorage.removeItem(
      "banticoOrganisationId",
    );

    window.localStorage.removeItem(
      "organisationId",
    );

    window.localStorage.removeItem(
      "bantico:selectedWorkspaceId",
    );

    window.localStorage.removeItem(
      "workspaceId",
    );

    window.localStorage.setItem(
      "banticoOrganisationId",
      invite.organisationId,
    );

    window.localStorage.setItem(
      "organisationId",
      invite.organisationId,
    );

    window.localStorage.setItem(
      "bantico:selectedWorkspaceId",
      invite.workspaceId,
    );

    window.localStorage.setItem(
      "workspaceId",
      invite.workspaceId,
    );

    window.sessionStorage.setItem(
      "bantico.signup.organisationId",
      invite.organisationId,
    );

    window.sessionStorage.setItem(
      "bantico.signup.workspaceId",
      invite.workspaceId,
    );
  } catch {
    // Storage is convenience only.
  }
}

function OnboardingDots() {
  const labels = [
    "Create Profile",
    "Workspace",
    "About Work",
    "Setup",
    "Connections",
    "Preferences",
    "Review",
    "All Set",
  ];

  return (
    <div
      aria-label="Onboarding progress"
      className="flex items-center justify-center gap-2.5"
      role="status"
    >
      {labels.map(
        (label, index) => (
          <div
            key={label}
            aria-current={
              index === 0
                ? "step"
                : undefined
            }
            aria-label={`${label} - Step ${
              index + 1
            } of ${labels.length}`}
            className={`h-[5px] w-[5px] rounded-full ${
              index === 0
                ? "bg-[#7A74FF]"
                : "bg-black/[0.12]"
            }`}
          />
        ),
      )}
    </div>
  );
}

function TeamProfileFallback() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-[#F5F5F5] text-[14px] text-black/45">
      Loading…
    </div>
  );
}

function TeamProfilePageContent() {
  const router =
    useRouter();

  const searchParams =
    useSearchParams();

  const auth =
    useMemo(
      () => getAuth(app),
      [],
    );

  const fileInputRef =
    useRef<HTMLInputElement | null>(
      null,
    );

  const startedRef =
    useRef(false);

  const [
    firstName,
    setFirstName,
  ] = useState("");

  const [
    lastName,
    setLastName,
  ] = useState("");

  const [
    professionalRole,
    setProfessionalRole,
  ] =
    useState<ProfessionalRole | null>(
      null,
    );

  const [
    roleDropdownOpen,
    setRoleDropdownOpen,
  ] = useState(false);

  const [
    profileImage,
    setProfileImage,
  ] = useState("");

  const [
    selectedProfileFile,
    setSelectedProfileFile,
  ] = useState<File | null>(
    null,
  );

  const [
    selectedAvatarId,
    setSelectedAvatarId,
  ] =
    useState<AvatarOptionId | null>(
      null,
    );

  const [
    imageModalOpen,
    setImageModalOpen,
  ] = useState(false);

  const [
    dragging,
    setDragging,
  ] = useState(false);

  const [
    imageError,
    setImageError,
  ] =
    useState<string | null>(
      null,
    );

  const [
    invite,
    setInvite,
  ] =
    useState<InviteData | null>(
      null,
    );

  const [
    currentUser,
    setCurrentUser,
  ] =
    useState<User | null>(
      auth.currentUser,
    );

  const [
    authReady,
    setAuthReady,
  ] = useState(false);

  const [
    loadingInvite,
    setLoadingInvite,
  ] = useState(true);

  const [
    isSaving,
    setIsSaving,
  ] = useState(false);

  const [
    pageError,
    setPageError,
  ] =
    useState<string | null>(
      null,
    );

  const email =
    normalizeEmail(
      searchParams.get(
        "email",
      ),
    );

  const code =
    clean(
      searchParams.get(
        "code",
      ),
    );

  const next =
    clean(
      searchParams.get(
        "next",
      ),
    );

  const inviteContext =
    useMemo(
      () =>
        parseInviteNext(
          next,
        ),
      [next],
    );

  const selectedAvatar =
    AVATAR_OPTIONS.find(
      (avatar) =>
        avatar.id ===
        selectedAvatarId,
    ) || null;

  const selectedProfessionalRole =
    PROFESSIONAL_ROLE_OPTIONS.find(
      (option) =>
        option.value ===
        professionalRole,
    ) || null;

  const canContinue =
    Boolean(
      firstName.trim() &&
        lastName.trim() &&
        professionalRole,
    );

  useEffect(() => {
    const stored =
      window.sessionStorage.getItem(
        TEAM_IMAGE_KEY,
      );

    if (stored) {
      setProfileImage(
        stored,
      );
    }
  }, []);

  useEffect(() => {
    return onAuthStateChanged(
      auth,
      (user) => {
        setCurrentUser(user);
        setAuthReady(true);
      },
    );
  }, [auth]);

  useEffect(() => {
    if (
      !authReady ||
      startedRef.current
    ) {
      return;
    }

    startedRef.current = true;

    void (async () => {
      setLoadingInvite(true);
      setPageError(null);

      try {
        if (
          !email ||
          !inviteContext
        ) {
          throw new Error(
            "This team invitation link is incomplete.",
          );
        }

        let user =
          currentUser;

        /*
         * Keep the login response outside the authentication branch because
         * we use the canonical invite token from that response afterwards.
         */
        let loginResult: {
          customToken?: string;
          error?: string;
          message?: string;
          workspace?: {
            inviteToken?: string;
          } | null;
        } | null = null;

        const signedInEmail =
          normalizeEmail(
            user?.email,
          );

        /*
         * Authenticate first.
         *
         * We intentionally do NOT read TeamInvites from Firestore here.
         * The invited browser user may not have permission to read that
         * pending-invite document. acceptTeamInvite is the backend source
         * of truth and validates the invite/token when Continue is clicked.
         */
        if (
          !user ||
          signedInEmail !== email
        ) {
          if (
            !/^[0-9]{6}$/.test(code)
          ) {
            throw new Error(
              "This login link is invalid or incomplete.",
            );
          }

          const response =
            await fetch(
              GET_LOGIN_AUTH_TOKEN_URL,
              {
                method: "POST",
                headers: {
                  "Content-Type":
                    "application/json",
                },
                body:
                  JSON.stringify({
                    email,
                    code,
                    authContext:
                      "team_invite",
                    organisationId:
                      inviteContext.organisationId,
                    workspaceId:
                      inviteContext.workspaceId,
                    businessId:
                      inviteContext.workspaceId,
                    ownerUid:
                      inviteContext.workspaceId,
                    inviteId:
                      inviteContext.inviteId,
                    token:
                      inviteContext.token,
                  }),
              },
            );

          loginResult =
            await response
              .json()
              .catch(
                () => null,
              );

          if (
            !response.ok ||
            !loginResult?.customToken
          ) {
            throw new Error(
              loginResult?.error ||
                loginResult?.message ||
                "Could not verify this team invitation.",
            );
          }

          const credential =
            await signInWithCustomToken(
              auth,
              loginResult.customToken,
            );

          user =
            credential.user;
        }

        setCurrentUser(user);

        /*
         * Dynamic invite context comes from:
         * /team/invite/{workspaceId}/{inviteId}
         * ?organisationId=...
         * &token=...
         *
         * Nothing is hardcoded.
         */
        /*
         * getLoginAuthToken returns the canonical token currently stored on
         * TeamInvites after the email OTP has been verified. Prefer it over
         * the token embedded in the browser URL so an older/resend link cannot
         * trap the user in an invalid-token loop.
         */
        const canonicalInviteToken =
          clean(
            loginResult?.workspace?.inviteToken,
          ) ||
          inviteContext.token;

        const loadedInvite: InviteData = {
          ...inviteContext,
          token:
            canonicalInviteToken,
          email,
        };

        /*
         * Accept the workspace invitation immediately after the invited
         * user has been authenticated successfully.
         *
         * This creates:
         * Organisation/{organisationId}/WorkSpace/{workspaceId}/People/{uid}
         *
         * and changes the TeamInvites document from "pending" to "active".
         *
         * The profile form below only enriches that People document.
         */
        await acceptTeamInviteForUser(
          user,
          loadedInvite,
        );

        persistInviteWorkspaceContext(
          loadedInvite,
        );

        setInvite(loadedInvite);

        identifyMixpanelUser(
          user.uid,
        );

        trackMixpanel(
          "Team Onboarding Step Viewed",
          {
            step:
              "create_profile",
            stepNumber: 1,
            inviteId:
              inviteContext.inviteId,
            organisationId:
              inviteContext.organisationId,
            workspaceId:
              inviteContext.workspaceId,
          },
        );
      } catch (error) {
        setPageError(
          error instanceof Error
            ? error.message
            : "Could not load this team invitation.",
        );
      } finally {
        setLoadingInvite(false);
      }
    })();
  }, [
    auth,
    authReady,
    code,
    currentUser,
    email,
    inviteContext,
  ]);

  function openFilePicker() {
    fileInputRef.current?.click();
  }

  async function useImageFile(
    file: File,
  ) {
    setImageError(
      null,
    );

    if (
      !file.type.startsWith(
        "image/",
      )
    ) {
      setImageError(
        "Please choose an image file.",
      );

      return;
    }

    if (
      file.size >
      5 * 1024 * 1024
    ) {
      setImageError(
        "Image must be smaller than 5 MB.",
      );

      return;
    }

    const reader =
      new FileReader();

    reader.onload = () => {
      if (
        typeof reader.result ===
        "string"
      ) {
        setProfileImage(
          reader.result,
        );

        setSelectedProfileFile(
          file,
        );

        setSelectedAvatarId(
          null,
        );

        window.sessionStorage.setItem(
          TEAM_IMAGE_KEY,
          reader.result,
        );
      }
    };

    reader.onerror = () => {
      setImageError(
        "Could not read this image.",
      );
    };

    reader.readAsDataURL(
      file,
    );
  }

  async function saveProfileAndContinue() {
    if (
      !canContinue ||
      isSaving
    ) {
      return;
    }

    const activeInvite: InviteData | null =
      invite ||
      (inviteContext && email
        ? {
            ...inviteContext,
            email,
          }
        : null);

    if (!activeInvite) {
      setPageError(
        "Could not find the accepted workspace invitation. Please reopen the original invite link.",
      );
      return;
    }

    const activeUser =
      currentUser ||
      auth.currentUser;

    /*
     * The invited user has already authenticated and the invite has already
     * been accepted before this form is shown. Do not compare Firebase's
     * user.email here: custom-token sessions may not expose an email on the
     * client user object even though the invite was successfully verified.
     *
     * Most importantly, Continue must never restart email verification.
     */
    if (!activeUser) {
      setPageError(
        "Your signed-in session is no longer available. Please reopen the original invite link.",
      );
      return;
    }

    setInvite(
      activeInvite,
    );

    setIsSaving(
      true,
    );

    setPageError(
      null,
    );

    try {
      const cleanFirstName =
        firstName.trim();

      const cleanLastName =
        lastName.trim();

      const fullName =
        `${cleanFirstName} ${cleanLastName}`;

      let profileImageUrl =
        "";

      if (
        selectedProfileFile
      ) {
        const extension =
          selectedProfileFile.name
            .split(".")
            .pop()
            ?.toLowerCase() ||
          "jpg";

        const storage =
          getStorage(app);

        const imageRef =
          storageRef(
            storage,
            `Organisation/${activeInvite.organisationId}/WorkSpace/${activeInvite.workspaceId}/People/${activeUser.uid}/profile/avatar.${extension}`,
          );

        await uploadBytes(
          imageRef,
          selectedProfileFile,
          {
            contentType:
              selectedProfileFile.type,
          },
        );

        profileImageUrl =
          await getDownloadURL(
            imageRef,
          );
      }

      const personRef =
        doc(
          db,
          "Organisation",
          activeInvite.organisationId,
          "WorkSpace",
          activeInvite.workspaceId,
          "People",
          activeUser.uid,
        );

      const profileData: Record<
        string,
        unknown
      > = {
        firstName:
          cleanFirstName,
        lastName:
          cleanLastName,
        fullName,
        name:
          fullName,
        professionalRole:
          professionalRole,
        professionalRoleLabel:
          selectedProfessionalRole?.label ||
          "",
        updatedAt:
          serverTimestamp(),
      };

      if (
        profileImageUrl
      ) {
        profileData.profileType =
          "uploaded_image";

        profileData.profileImageUrl =
          profileImageUrl;
      } else if (
        selectedAvatar
      ) {
        profileData.profileType =
          "boring_avatar";

        profileData.boringAvatar =
          {
            id:
              selectedAvatar.id,
            seed:
              selectedAvatar.seed,
            name:
              selectedAvatar.seed,
            variant:
              "marble",
            colors: [
              ...selectedAvatar.colors,
            ],
          };
      }

      await setDoc(
        personRef,
        profileData,
        {
          merge: true,
        },
      );

      persistInviteWorkspaceContext(
        activeInvite,
      );

      try {
        window.sessionStorage.removeItem(
          TEAM_IMAGE_KEY,
        );
      } catch {
        // Storage is convenience only.
      }

      /*
       * Analytics must NEVER block onboarding navigation.
       * If Mixpanel fails, the profile is still saved and the user continues.
       */
      try {
        identifyMixpanelUser(
          activeUser.uid,
        );

        setMixpanelPeople({
          $email:
            activeInvite.email,
          $first_name:
            cleanFirstName,
          $last_name:
            cleanLastName,
          $name:
            fullName,
          professionalRole:
            professionalRole,
          professionalRoleLabel:
            selectedProfessionalRole?.label ||
            "",
          organisationId:
            activeInvite.organisationId,
          workspaceId:
            activeInvite.workspaceId,
          onboardingStep:
            "team_create_profile",
        });

        trackMixpanel(
          "Team Onboarding Step Completed",
          {
            step:
              "create_profile",
            stepNumber: 1,
            organisationId:
              activeInvite.organisationId,
            workspaceId:
              activeInvite.workspaceId,
            inviteId:
              activeInvite.inviteId,
            profileType:
              profileImageUrl
                ? "uploaded_image"
                : selectedAvatar
                  ? "boring_avatar"
                  : "none",
          },
        );
      } catch (analyticsError) {
        console.warn(
          "Team onboarding analytics failed:",
          analyticsError,
        );
      }

      /*
       * The critical profile write succeeded.
       * Use a hard navigation here so no stale route/auth state can trap
       * the invited user on this page.
       */
      window.location.assign(
        "/team-signup/all-set",
      );
      return;
    } catch (error) {
      console.error(
        "Could not save team profile:",
        error,
      );

      setPageError(
        error instanceof Error
          ? error.message
          : "Could not save your profile.",
      );
    } finally {
      setIsSaving(
        false,
      );
    }
  }

  async function handleLogout() {
    try {
      await signOut(
        auth,
      );
    } finally {
      router.replace(
        "/login",
      );
    }
  }

  return (
    <div
      className="relative min-h-screen bg-[#F5F5F5] text-[#6D6F76]"
      style={{
        fontFamily:
          'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
      }}
    >
      <div className="absolute top-0 z-40 flex h-[40px] w-full items-center justify-between px-[14px] text-[#A1A2A8]">
        <div className="flex flex-1 items-center justify-start">
          <span
            className="flex h-5 w-5 shrink-0 items-center justify-center overflow-hidden"
            style={{
              width: 20,
              height: 20,
              minWidth: 20,
              minHeight: 20,
              maxWidth: 20,
              maxHeight: 20,
            }}
          >
            <img
              src="/Bantico_logo.svg"
              alt="Bantico"
              width={20}
              height={20}
              className="block h-5 w-5 object-contain"
              style={{
                width: 20,
                height: 20,
                minWidth: 20,
                minHeight: 20,
                maxWidth: 20,
                maxHeight: 20,
              }}
              draggable={false}
            />
          </span>
        </div>

        <div className="flex flex-1 items-center justify-center">
          <OnboardingDots />
        </div>

        <div className="flex flex-1 items-center justify-end gap-2 text-[12px] font-[450]">
          <span className="hidden sm:inline">
            {invite?.email ||
              email}
          </span>

          <button
            type="button"
            onClick={() =>
              void handleLogout()
            }
            className="text-[#313238] transition hover:text-black"
          >
            Log out
          </button>
        </div>
      </div>

      <div className="flex min-h-screen items-center justify-center overflow-auto bg-[#F5F5F5] py-8">
        <form
          className="flex w-full flex-col gap-4 px-9 sm:w-[480px] sm:px-0"
          onSubmit={(
            event,
          ) => {
            event.preventDefault();

            void saveProfileAndContinue();
          }}
        >
          <h1 className="mb-2 text-[24px] font-[500] leading-[1.25] tracking-[-0.03em] text-[#27282D]">
            Create your profile
          </h1>

          {pageError ? (
            <div
              role="alert"
              className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-[13px] leading-[1.45] text-red-700"
            >
              {pageError}
            </div>
          ) : null}

          <div className="flex items-center gap-3 py-1">
            <button
              type="button"
              onClick={() =>
                setImageModalOpen(
                  true,
                )
              }
              className="grid h-[54px] w-[54px] shrink-0 place-items-center overflow-hidden rounded-full border border-[#D9DADD] bg-[#FAFAFA] transition hover:border-[#BEB9FF]"
              aria-label="Choose profile image"
            >
              {profileImage ? (
                <img
                  src={
                    profileImage
                  }
                  alt=""
                  className="h-full w-full object-cover"
                />
              ) : selectedAvatar ? (
                <Avatar
                  size={54}
                  name={
                    selectedAvatar.seed
                  }
                  colors={
                    selectedAvatar.colors
                  }
                  variant="marble"
                />
              ) : (
                <ImageIcon className="h-[17px] w-[17px] text-[#999BA1]" />
              )}
            </button>

            <div>
              <div className="text-[13px] font-[500] text-[#34353A]">
                Profile image
              </div>

              <button
                type="button"
                onClick={() =>
                  setImageModalOpen(
                    true,
                  )
                }
                className="mt-0.5 text-[12px] font-[500] text-[#7A74FF] transition hover:text-[#665FF0]"
              >
                Upload or choose avatar
              </button>
            </div>
          </div>

          <label className="text-[15px] font-[450] text-[#606168]">
            Name

            <div className="mt-2 flex flex-col gap-[10px] sm:flex-row">
              <input
                autoComplete="given-name"
                name="firstName"
                placeholder="First"
                type="text"
                value={
                  firstName
                }
                onChange={(
                  event,
                ) =>
                  setFirstName(
                    event.target.value,
                  )
                }
                className="min-h-11 w-full min-w-0 rounded-md border-[0.5px] border-[#CDCED2] bg-transparent px-[14px] pr-2.5 text-[15px] text-[#292A2F] outline-none transition placeholder:text-[#A2A4AA] hover:border-[#AEB0B5] focus:border-[#7A74FF] focus:ring-1 focus:ring-[#7A74FF]/20"
              />

              <input
                autoComplete="family-name"
                name="lastName"
                placeholder="Last"
                type="text"
                value={
                  lastName
                }
                onChange={(
                  event,
                ) =>
                  setLastName(
                    event.target.value,
                  )
                }
                className="min-h-11 w-full min-w-0 rounded-md border-[0.5px] border-[#CDCED2] bg-transparent px-[14px] pr-2.5 text-[15px] text-[#292A2F] outline-none transition placeholder:text-[#A2A4AA] hover:border-[#AEB0B5] focus:border-[#7A74FF] focus:ring-1 focus:ring-[#7A74FF]/20"
              />
            </div>
          </label>

          <label className="text-[15px] font-[450] text-[#606168]">
            What&apos;s your role?

            <div className="relative mt-2">
              <button
                type="button"
                role="combobox"
                aria-expanded={roleDropdownOpen}
                onClick={() =>
                  setRoleDropdownOpen(
                    (open) => !open,
                  )
                }
                className="flex min-h-11 w-full items-center justify-between rounded-md border-[0.5px] border-[#CDCED2] bg-transparent px-[14px] text-left text-[15px] text-[#292A2F] outline-none transition hover:border-[#AEB0B5] hover:bg-black/[0.01] focus:border-[#7A74FF] focus:ring-1 focus:ring-[#7A74FF]/20"
              >
                <span
                  className={
                    selectedProfessionalRole
                      ? "text-[#292A2F]"
                      : "text-[#A2A4AA]"
                  }
                >
                  {selectedProfessionalRole?.label ||
                    "Select your role"}
                </span>

                <ChevronDown
                  className={`h-[18px] w-[18px] shrink-0 text-[#777980] transition-transform ${
                    roleDropdownOpen
                      ? "rotate-180"
                      : ""
                  }`}
                />
              </button>

              {roleDropdownOpen ? (
                <div className="absolute left-0 right-0 top-[calc(100%+6px)] z-50 overflow-hidden rounded-md border border-black/[0.08] bg-white py-1 shadow-[0_12px_32px_rgba(0,0,0,0.12)]">
                  {PROFESSIONAL_ROLE_OPTIONS.map(
                    (option) => (
                      <button
                        key={option.value}
                        type="button"
                        onClick={() => {
                          setProfessionalRole(
                            option.value,
                          );
                          setRoleDropdownOpen(
                            false,
                          );
                        }}
                        className={`flex w-full items-center px-[14px] py-[9px] text-left text-[14px] transition hover:bg-[#F5F5F5] ${
                          professionalRole ===
                          option.value
                            ? "bg-[#F5F5F5] font-[500] text-[#292A2F]"
                            : "text-[#4F5056]"
                        }`}
                      >
                        {option.label}
                      </button>
                    ),
                  )}
                </div>
              ) : null}
            </div>
          </label>

          <button
            className="mt-2 inline-flex h-11 w-full items-center justify-center rounded-md border-[0.5px] border-[#1F2024] bg-[#1F2024] px-[14px] text-[15px] font-[500] text-white shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition hover:bg-black disabled:border-[#D1D2D5] disabled:bg-[#E7E7E9] disabled:text-[#9A9BA0] disabled:cursor-not-allowed disabled:shadow-none"
            disabled={
              !canContinue ||
              isSaving
            }
            type="submit"
          >
            {isSaving
              ? "Saving…"
              : "Continue"}
          </button>
        </form>
      </div>

      {imageModalOpen ? (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/25 px-4"
          onMouseDown={(
            event,
          ) => {
            if (
              event.target ===
              event.currentTarget
            ) {
              setImageModalOpen(
                false,
              );
            }
          }}
        >
          <div className="w-full max-w-[520px] overflow-hidden rounded-xl border border-black/[0.08] bg-white shadow-[0_24px_80px_rgba(0,0,0,0.18)]">
            <div className="flex items-center justify-between border-b border-[#ECEDEF] px-6 py-5">
              <div className="flex items-center gap-2.5">
                <ImageIcon className="h-4 w-4 text-[#414141]" />

                <h2 className="text-[15px] font-semibold text-[#333638]">
                  Profile image
                </h2>
              </div>

              <button
                type="button"
                onClick={() =>
                  setImageModalOpen(
                    false,
                  )
                }
                className="grid h-7 w-7 place-items-center rounded-md text-[#69707D] transition hover:bg-[#F4F4F5] hover:text-[#333638]"
                aria-label="Close"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="px-6 py-6">
              {profileImage || selectedAvatar ? (
                <div className="mb-5 flex justify-center">
                  <button
                    type="button"
                    onClick={openFilePicker}
                    className="grid h-[120px] w-[120px] shrink-0 place-items-center overflow-hidden rounded-full border border-[#D9DADD] bg-[#FAFAFA] transition hover:border-[#BEB9FF]"
                    aria-label="Change profile image"
                  >
                    {profileImage ? (
                      <img
                        src={profileImage}
                        alt=""
                        className="h-full w-full object-cover"
                      />
                    ) : selectedAvatar ? (
                      <Avatar
                        size={120}
                        name={selectedAvatar.seed}
                        colors={selectedAvatar.colors}
                        variant="marble"
                      />
                    ) : null}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={openFilePicker}
                  onDragOver={(
                    event,
                  ) => {
                    event.preventDefault();

                    setDragging(
                      true,
                    );
                  }}
                  onDragLeave={() =>
                    setDragging(
                      false,
                    )
                  }
                  onDrop={(
                    event,
                  ) => {
                    event.preventDefault();

                    setDragging(
                      false,
                    );

                    const file =
                      event.dataTransfer
                        .files?.[0];

                    if (file) {
                      void useImageFile(
                        file,
                      );
                    }
                  }}
                  className={`flex h-[118px] w-full flex-col items-center justify-center rounded-lg border border-dashed transition ${
                    dragging
                      ? "border-[#7A74FF] bg-[#F7F6FF]"
                      : "border-[#D7DADD] bg-white hover:border-[#BEB9FF] hover:bg-[#FCFCFF]"
                  }`}
                >
                  <Upload className="h-5 w-5 text-[#69707D]" />

                  <span className="mt-3 text-[13px] font-medium text-[#7A74FF]">
                    Browse files or drag and drop here
                  </span>

                  <span className="mt-1 text-[11px] text-[#979B99]">
                    PNG, JPG or WEBP · max 5 MB
                  </span>
                </button>
              )}

              <input
                ref={
                  fileInputRef
                }
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(
                  event,
                ) => {
                  const file =
                    event.target
                      .files?.[0];

                  if (file) {
                    void useImageFile(
                      file,
                    );
                  }

                  event.currentTarget.value =
                    "";
                }}
              />

              {imageError ? (
                <p className="mt-3 text-[12px] text-red-500">
                  {imageError}
                </p>
              ) : null}

              {!profileImage && !selectedAvatar ? (
                <div className="my-5 flex items-center gap-3">
                  <div className="h-px flex-1 bg-[#ECEDEF]" />
                  <span className="text-[11px] text-[#9A9E9C]">
                    or
                  </span>
                  <div className="h-px flex-1 bg-[#ECEDEF]" />
                </div>
              ) : null}

              <div className="text-[13px] font-medium text-[#414141]">
                Choose an avatar
              </div>

              <div className="mt-3 grid grid-cols-4 gap-3 sm:grid-cols-8">
                {AVATAR_OPTIONS.map(
                  (avatar) => (
                    <button
                      key={
                        avatar.id
                      }
                      type="button"
                      onClick={() => {
                        setSelectedAvatarId(
                          avatar.id,
                        );

                        setProfileImage(
                          "",
                        );

                        setSelectedProfileFile(
                          null,
                        );

                        window.sessionStorage.removeItem(
                          TEAM_IMAGE_KEY,
                        );
                      }}
                      className={`grid aspect-square place-items-center overflow-hidden rounded-full bg-white transition ${
                        selectedAvatarId ===
                          avatar.id &&
                        !profileImage
                          ? "border-[#7A74FF] rounded-full ring-2 ring-[#7A74FF]/45"
                          : " hover:border-[#7A74FF]"
                      }`}
                      aria-label={`Choose avatar ${avatar.id}`}
                    >
                      <Avatar
                        size={44}
                        name={
                          avatar.seed
                        }
                        colors={
                          avatar.colors
                        }
                        variant="marble"
                      />
                    </button>
                  ),
                )}
              </div>
            </div>

            <div className="flex justify-end border-t border-[#ECEDEF] px-6 py-4">
              <button
                type="button"
                onClick={() =>
                  setImageModalOpen(
                    false,
                  )
                }
                className="inline-flex h-9 items-center justify-center rounded-md bg-[#918DEF] px-4 text-[13px] font-medium text-white transition hover:bg-[#7A74FF]"
              >
                Save changes
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export default function TeamCreateProfilePage() {
  return (
    <Suspense
      fallback={
        <TeamProfileFallback />
      }
    >
      <TeamProfilePageContent />
    </Suspense>
  );
}
