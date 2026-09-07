"use client";

import React, {
  useEffect,
  useRef,
  useState,
} from "react";
import { useRouter } from "next/navigation";
import {
  ChevronDown,
  Image as ImageIcon,
  Upload,
  X,
} from "lucide-react";
import Avatar from "boring-avatars";
import { getAuth, signOut } from "firebase/auth";
import {
  collection,
  doc,
  serverTimestamp,
  writeBatch,
} from "firebase/firestore";
import {
  getDownloadURL,
  getStorage,
  ref as storageRef,
  uploadBytes,
} from "firebase/storage";

import {
  app,
  db,
} from "@/lib/firebaseClient";
import {
  identifyMixpanelUser,
  setMixpanelPeople,
  trackMixpanel,
} from "@/components/analytics/MixpanelAnalytics";

const SIGNUP_DRAFT_KEY =
  "bantico_signup_draft";

const OWNER_IMAGE_KEY =
  "bantico.signup.ownerProfileImage";

const ORGANISATION_ID_KEY =
  "bantico.signup.organisationId";

const WORKSPACE_ID_KEY =
  "bantico.signup.workspaceId";

const ONBOARDING_STARTED_ANALYTICS_KEY =
  "bantico.analytics.onboardingStarted";

const BORING_AVATAR_SEEDS = [
  "Amelia",
  "Maya",
  "Mary",
  "Margaret",
] as const;

const BORING_AVATAR_PALETTES = [
  
["#7c7adc","#ed0b65","#5191c2","#fcae11","#b58dbf", ],
["#ff4746","#e8da5e","#92b55f","#487d76","#4b4452"],
["#ffc52c","#fb0c06", "#fb0c06", "#fcae11", "#77477e"],
["#fa3419","#f3e1b6","#7cbc9a","#23998e","#1d5e69"],
["#fb6f24","#8ca315","#5191c1","#1e6495","#0a4b75"],
["#fb6f24","#1552a2","#5191c1","#1e6495","#0a4b75"]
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

type OwnerDraft = {
  uid?: string;
  firstName?: string;
  lastName?: string;
  fullName?: string;
  email?: string;
  role?: "owner";
  professionalRole?: ProfessionalRole;
  professionalRoleLabel?: string;
  profileImageDataUrl?: string;
  avatarId?: AvatarOptionId;
  avatarSeed?: string;
};

function ProgressLine({
  step,
}: {
  step: number;
}) {
  const total = 10;

  const targetProgress =
    (step / total) * 100;

  const fallbackProgress =
    Math.max(
      0,
      ((step - 1) / total) * 100,
    );

  const [progress, setProgress] =
    useState(
      fallbackProgress,
    );

  useEffect(() => {
    let previousProgress =
      fallbackProgress;

    if (
      typeof window !==
      "undefined"
    ) {
      const stored =
        window.sessionStorage.getItem(
          "bantico_signup_progress",
        );

      const parsed =
        stored !== null
          ? Number(stored)
          : NaN;

      if (
        Number.isFinite(parsed)
      ) {
        previousProgress =
          Math.max(
            0,
            Math.min(
              100,
              parsed,
            ),
          );
      }
    }

    setProgress(
      previousProgress,
    );

    let secondFrame = 0;

    const firstFrame =
      window.requestAnimationFrame(
        () => {
          secondFrame =
            window.requestAnimationFrame(
              () => {
                setProgress(
                  targetProgress,
                );
              },
            );
        },
      );

    window.sessionStorage.setItem(
      "bantico_signup_progress",
      String(
        targetProgress,
      ),
    );

    return () => {
      window.cancelAnimationFrame(
        firstFrame,
      );

      if (secondFrame) {
        window.cancelAnimationFrame(
          secondFrame,
        );
      }
    };
  }, [
    fallbackProgress,
    targetProgress,
  ]);

  return (
    <div
      className="h-[3px] w-full overflow-hidden bg-[#ECECEF]"
      aria-label={`Onboarding step ${step} of ${total}`}
    >
      <div
        className="h-full bg-[#7A74FF] will-change-[width]"
        style={{
          width:
            `${progress}%`,
          transition:
            "width 650ms cubic-bezier(0.22, 1, 0.36, 1)",
        }}
      />
    </div>
  );
}

function readSignupDraft() {
  if (
    typeof window ===
    "undefined"
  ) {
    return {};
  }

  try {
    const stored =
      window.sessionStorage.getItem(
        SIGNUP_DRAFT_KEY,
      );

    if (!stored) {
      return {};
    }

    return JSON.parse(
      stored,
    ) as Record<
      string,
      unknown
    >;
  } catch {
    return {};
  }
}


function clearStaleSignupStateForUser(
  uid: string,
) {
  if (
    typeof window ===
    "undefined"
  ) {
    return false;
  }

  const draft =
    readSignupDraft();

  const storedUid =
    window.sessionStorage
      .getItem(
        "bantico.signup.uid",
      )
      ?.trim() ||
    "";

  const draftUid =
    typeof draft.uid ===
    "string"
      ? draft.uid.trim()
      : "";

  const hasStoredOrganisationId =
    Boolean(
      window.sessionStorage.getItem(
        ORGANISATION_ID_KEY,
      ) ||
      (
        typeof draft.organisationId ===
        "string"
          ? draft.organisationId.trim()
          : ""
      ),
    );

  const hasStoredWorkspaceId =
    Boolean(
      window.sessionStorage.getItem(
        WORKSPACE_ID_KEY,
      ) ||
      (
        typeof draft.workspaceId ===
        "string"
          ? draft.workspaceId.trim()
          : ""
      ),
    );

  const belongsToDifferentUser =
    Boolean(
      storedUid &&
        storedUid !== uid,
    ) ||
    Boolean(
      draftUid &&
        draftUid !== uid,
    );

  // A previous signup attempt can leave organisation/workspace IDs behind
  // without leaving the UID that created them. Reusing those IDs makes the
  // following batch an UPDATE against documents this user may not own, which
  // Firestore correctly rejects with permission-denied.
  const hasUnboundWorkspaceState =
    (hasStoredOrganisationId ||
      hasStoredWorkspaceId) &&
    !storedUid &&
    !draftUid;

  if (
    !belongsToDifferentUser &&
    !hasUnboundWorkspaceState
  ) {
    return false;
  }

  window.sessionStorage.removeItem(
    ORGANISATION_ID_KEY,
  );

  window.sessionStorage.removeItem(
    WORKSPACE_ID_KEY,
  );

  window.sessionStorage.removeItem(
    SIGNUP_DRAFT_KEY,
  );

  window.sessionStorage.removeItem(
    OWNER_IMAGE_KEY,
  );

  window.sessionStorage.removeItem(
    "bantico_signup_progress",
  );

  window.sessionStorage.removeItem(
    ONBOARDING_STARTED_ANALYTICS_KEY,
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

  window.sessionStorage.setItem(
    "bantico.signup.uid",
    uid,
  );

  return true;
}

export default function OwnerProfilePage() {
  const router = useRouter();

  const fileInputRef =
    useRef<HTMLInputElement | null>(
      null,
    );

  const [firstName, setFirstName] =
    useState("");

  const [lastName, setLastName] =
    useState("");

  const [
    displayEmail,
    setDisplayEmail,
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

  const [profileImage, setProfileImage] =
    useState("");

  const [
    selectedProfileFile,
    setSelectedProfileFile,
  ] = useState<File | null>(
    null,
  );

  const [isSaving, setIsSaving] =
    useState(false);

  const ownerStepViewedRef =
    useRef(false);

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
  ] = useState<
    string | null
  >(null);

  useEffect(() => {
    const authenticatedUser =
      getAuth(app).currentUser;

    const staleStateCleared =
      authenticatedUser
        ? clearStaleSignupStateForUser(
            authenticatedUser.uid,
          )
        : false;

    const draft =
      staleStateCleared
        ? {}
        : readSignupDraft();

    const owner =
      (
        draft.owner ||
        {}
      ) as OwnerDraft;

    setDisplayEmail(
      authenticatedUser?.email
        ?.trim()
        .toLowerCase() ||
        (
          typeof owner.email ===
          "string"
            ? owner.email
            : ""
        ) ||
        window.sessionStorage.getItem(
          "bantico.signup.email",
        ) ||
        "",
    );

    if (
      typeof owner.firstName ===
      "string"
    ) {
      setFirstName(
        owner.firstName,
      );
    }

    if (
      typeof owner.lastName ===
      "string"
    ) {
      setLastName(
        owner.lastName,
      );
    }

    if (
      typeof owner.professionalRole ===
        "string" &&
      PROFESSIONAL_ROLE_OPTIONS.some(
        (option) =>
          option.value ===
          owner.professionalRole,
      )
    ) {
      setProfessionalRole(
        owner.professionalRole as ProfessionalRole,
      );
    }

    if (
      typeof owner.avatarId ===
        "string" &&
      AVATAR_OPTIONS.some(
        (avatar) =>
          avatar.id ===
          owner.avatarId,
      )
    ) {
      setSelectedAvatarId(
        owner.avatarId as AvatarOptionId,
      );
    }

    const storedImage =
      window.sessionStorage.getItem(
        OWNER_IMAGE_KEY,
      );

    if (storedImage) {
      setProfileImage(
        storedImage,
      );
    } else if (
      typeof owner.profileImageDataUrl ===
      "string"
    ) {
      setProfileImage(
        owner.profileImageDataUrl,
      );
    }

    if (
      !ownerStepViewedRef.current
    ) {
      ownerStepViewedRef.current =
        true;

      trackMixpanel(
        "Onboarding Step Viewed",
        {
          step:
            "owner_profile",
          stepNumber: 1,
          totalSteps: 10,
        },
      );
    }
  }, []);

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
    firstName.trim().length >
      0 &&
    lastName.trim().length >
      0 &&
    Boolean(professionalRole);

  async function saveOwnerAndContinue() {
    if (
      !canContinue ||
      isSaving
    ) {
      return;
    }

    setIsSaving(true);

    try {
      const currentUser =
        getAuth(app).currentUser;

      if (!currentUser) {
        throw new Error(
          "You are not signed in. Please sign in again.",
        );
      }

      const uid =
        currentUser.uid;

      clearStaleSignupStateForUser(
        uid,
      );

      const verifiedEmail =
        currentUser.email
          ?.trim()
          .toLowerCase() ||
        window.sessionStorage.getItem(
          "bantico.signup.email",
        ) ||
        "";

      const draft =
        readSignupDraft();

      const cleanFirstName =
        firstName.trim();

      const cleanLastName =
        lastName.trim();

      let organisationId =
        window.sessionStorage.getItem(
          ORGANISATION_ID_KEY,
        ) ||
        (
          draft.organisationId as
            | string
            | undefined
        ) ||
        "";

      const organisationAlreadyExisted =
        Boolean(organisationId);

      if (!organisationId) {
        organisationId =
          doc(
            collection(
              db,
              "Organisation",
            ),
          ).id;
      }

      const organisationRef =
        doc(
          db,
          "Organisation",
          organisationId,
        );

      let workspaceId =
        window.sessionStorage.getItem(
          WORKSPACE_ID_KEY,
        ) ||
        (
          draft.workspaceId as
            | string
            | undefined
        ) ||
        "";

      const workspaceAlreadyExisted =
        Boolean(workspaceId);

      if (!workspaceId) {
        workspaceId =
          doc(
            collection(
              organisationRef,
              "WorkSpace",
            ),
          ).id;
      }

      const workspaceRef =
        doc(
          organisationRef,
          "WorkSpace",
          workspaceId,
        );

      const personRef =
        doc(
          workspaceRef,
          "People",
          uid,
        );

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
            `Organisation/${organisationId}/WorkSpace/${workspaceId}/People/${uid}/profile/avatar.${extension}`,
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

      const owner: OwnerDraft = {
        uid,
        firstName:
          cleanFirstName,
        lastName:
          cleanLastName,
        fullName:
          `${cleanFirstName} ${cleanLastName}`,
        email:
          verifiedEmail,
        role: "owner",
        professionalRole:
          professionalRole ||
          undefined,
        professionalRoleLabel:
          selectedProfessionalRole?.label ||
          undefined,
        avatarId:
          selectedAvatar?.id ||
          undefined,
        avatarSeed:
          selectedAvatar?.seed ||
          undefined,
        profileImageDataUrl:
          profileImage ||
          undefined,
      };

      const batch =
        writeBatch(db);

      batch.set(
        organisationRef,
        {
          id:
            organisationId,
          organisationId,
          ownerUid:
            uid,
          status:
            "onboarding",
          updatedAt:
            serverTimestamp(),
        },
        {
          merge: true,
        },
      );

      batch.set(
        workspaceRef,
        {
          id:
            workspaceId,
          workspaceId,
          organisationId,
          ownerUid:
            uid,
          status:
            "onboarding",
          updatedAt:
            serverTimestamp(),
        },
        {
          merge: true,
        },
      );

      const personData: Record<
        string,
        unknown
      > = {
        id: uid,
        personId: uid,
        uid,
        organisationId,
        workspaceId,

        firstName:
          cleanFirstName,
        lastName:
          cleanLastName,
        fullName:
          `${cleanFirstName} ${cleanLastName}`,
        email:
          verifiedEmail,

        role: "owner",
        isOwner: true,
        status: "active",

        professionalRole:
          professionalRole,
        professionalRoleLabel:
          selectedProfessionalRole?.label ||
          "",

        profileType:
          profileImageUrl
            ? "uploaded_image"
            : selectedAvatar
              ? "boring_avatar"
              : "none",

        updatedAt:
          serverTimestamp(),
      };

      if (profileImageUrl) {
        personData.profileImageUrl =
          profileImageUrl;
      }

      if (selectedAvatar) {
        personData.boringAvatar = {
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

      batch.set(
        personRef,
        personData,
        {
          merge: true,
        },
      );

      await batch.commit();

      identifyMixpanelUser(
        uid,
      );

      if (!workspaceAlreadyExisted) {
        trackMixpanel(
          "Workspace Created",
          {
            userId: uid,
            organisationId,
            workspaceId,
            source: "signup_owner",
            funnel:
              "signup_paid_activation",
            organisationCreated:
              !organisationAlreadyExisted,
          },
        );
      }

      const onboardingStartedTracked =
        window.sessionStorage.getItem(
          ONBOARDING_STARTED_ANALYTICS_KEY,
        ) === "true";

      if (!onboardingStartedTracked) {
        trackMixpanel(
          "Onboarding Started",
          {
            userId: uid,
            organisationId,
            workspaceId,
            source: "signup_owner",
            step:
              "owner_profile",
            stepNumber: 1,
            totalSteps: 10,
            funnel:
              "signup_paid_activation",
          },
        );

        window.sessionStorage.setItem(
          ONBOARDING_STARTED_ANALYTICS_KEY,
          "true",
        );
      }

      setMixpanelPeople({
        $email:
          verifiedEmail,
        $first_name:
          cleanFirstName,
        $last_name:
          cleanLastName,
        $name:
          `${cleanFirstName} ${cleanLastName}`,
        role:
          "owner",
        professionalRole:
          professionalRole,
        professionalRoleLabel:
          selectedProfessionalRole?.label ||
          "",
        organisationId,
        workspaceId,
        onboardingStep:
          "owner_profile",
        onboardingStepNumber:
          1,
      });

      trackMixpanel(
        "Onboarding Step Completed",
        {
          step:
            "owner_profile",
          stepNumber: 1,
          totalSteps: 10,
          organisationId,
          workspaceId,
          funnel:
            "signup_paid_activation",
          role:
            "owner",
          professionalRole:
            professionalRole,
          professionalRoleLabel:
            selectedProfessionalRole?.label ||
            "",
          profileType:
            profileImageUrl
              ? "uploaded_image"
              : selectedAvatar
                ? "boring_avatar"
                : "none",
          hasProfileImage:
            Boolean(
              profileImageUrl,
            ),
          avatarId:
            selectedAvatar?.id ||
            null,
          avatarSeed:
            selectedAvatar?.seed ||
            null,
          avatarVariant:
            selectedAvatar
              ? "marble"
              : null,
        },
      );

      window.sessionStorage.setItem(
        ORGANISATION_ID_KEY,
        organisationId,
      );

      window.sessionStorage.setItem(
        WORKSPACE_ID_KEY,
        workspaceId,
      );

      window.sessionStorage.setItem(
        "bantico.signup.uid",
        uid,
      );

      window.sessionStorage.setItem(
        "bantico.signup.email",
        verifiedEmail,
      );

      window.sessionStorage.setItem(
        SIGNUP_DRAFT_KEY,
        JSON.stringify({
          ...draft,
          uid,
          email:
            verifiedEmail,
          organisationId,
          workspaceId,
          owner: {
            ...owner,
            profileImageUrl:
              profileImageUrl ||
              undefined,
            boringAvatar:
              selectedAvatar
                ? {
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
                  }
                : undefined,
          },
        }),
      );

      if (profileImage) {
        window.sessionStorage.setItem(
          OWNER_IMAGE_KEY,
          profileImage,
        );
      } else {
        window.sessionStorage.removeItem(
          OWNER_IMAGE_KEY,
        );
      }

      router.push(
        "/signup/business",
      );
    } catch (error) {
      console.error(
        "Failed to save owner profile:",
        error,
      );

      window.alert(
        error instanceof Error
          ? error.message
          : "Could not save your profile. Please try again.",
      );
    } finally {
      setIsSaving(false);
    }
  }

  function openFilePicker() {
    fileInputRef.current?.click();
  }

  async function useImageFile(
    file: File,
  ) {
    setImageError(null);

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
          OWNER_IMAGE_KEY,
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

  async function handleLogout() {
    try {
      await signOut(
        getAuth(app),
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
      <div className="absolute inset-x-0 top-0 z-50">
        <ProgressLine step={1} />
      </div>

      <div className="absolute top-[3px] z-40 flex h-[40px] w-full items-center justify-between px-[14px] text-[#A1A2A8]">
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

        <div className="flex flex-1 items-center justify-center" />

        <div className="flex flex-1 items-center justify-end gap-2 text-[12px] font-[450]">
          <span className="hidden sm:inline">
            {displayEmail}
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

            void saveOwnerAndContinue();
          }}
        >
          <h1 className="mb-2 text-[24px] font-[500] leading-[1.25] tracking-[-0.03em] text-[#27282D]">
            Create your profile
          </h1>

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

              {profileImage || selectedAvatar ? (
                <div className="mb-5 flex justify-center">
                  <button
                    type="button"
                    onClick={openFilePicker}
                    className="h-[120px] w-[120px] overflow-hidden rounded-full border border-[#D9DADD] transition hover:border-[#BEB9FF]"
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
                <>
                  <button
                    type="button"
                    onClick={
                      openFilePicker
                    }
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

                  {imageError ? (
                    <p className="mt-3 text-[12px] text-red-500">
                      {imageError}
                    </p>
                  ) : null}

                  <div className="my-5 flex items-center gap-3">
                    <div className="h-px flex-1 bg-[#ECEDEF]" />
                    <span className="text-[11px] text-[#9A9E9C]">
                      or
                    </span>
                    <div className="h-px flex-1 bg-[#ECEDEF]" />
                  </div>
                </>
              )}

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
                          OWNER_IMAGE_KEY,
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
