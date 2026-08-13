"use client";

import React, {
  useEffect,
  useRef,
  useState,
} from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Image as ImageIcon,
  Upload,
  X,
} from "lucide-react";
import Avatar from "boring-avatars";
import { getAuth } from "firebase/auth";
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

const BORING_AVATAR_COLORS = [
"#c4ddd6","#a970ff","#ecc9a7","#d8bee4","#ececdd"
];

const AVATAR_OPTIONS = [
  {
    id: "avatar-1",
    seed: "Maya River",
  },
  {
    id: "avatar-2",
    seed: "Noah Ember",
  },
  {
    id: "avatar-3",
    seed: "Luna Cedar",
  },
  {
    id: "avatar-4",
    seed: "Theo Coral",
  },
  {
    id: "avatar-5",
    seed: "Nia Meadow",
  },
  {
    id: "avatar-6",
    seed: "Leo Quartz",
  },
  {
    id: "avatar-7",
    seed: "Zara Willow",
  },
  {
    id: "avatar-8",
    seed: "Milo Dune",
  },
  {
    id: "avatar-9",
    seed: "Ava Bloom",
  },
  {
    id: "avatar-10",
    seed: "Kai Forest",
  },
  {
    id: "avatar-11",
    seed: "Sofia Mist",
  },
  {
    id: "avatar-12",
    seed: "Eli Stone",
  },
  {
    id: "avatar-13",
    seed: "Amara Cove",
  },
  {
    id: "avatar-14",
    seed: "Finn Vale",
  },
  {
    id: "avatar-15",
    seed: "Ivy Lake",
  },
  {
    id: "avatar-16",
    seed: "Jude Sky",
  },
] as const;

type AvatarOptionId =
  (typeof AVATAR_OPTIONS)[number]["id"];

type OwnerDraft = {
  uid?: string;
  firstName?: string;
  lastName?: string;
  fullName?: string;
  email?: string;
  role?: "owner";
  profileImageDataUrl?: string;
  avatarId?: AvatarOptionId;
  avatarSeed?: string;
};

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
    const draft =
      readSignupDraft();

    const owner =
      (
        draft.owner ||
        {}
      ) as OwnerDraft;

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

  const canContinue =
    firstName.trim().length >
      0 &&
    lastName.trim().length >
      0;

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
            "sunset",
          colors: [
            ...BORING_AVATAR_COLORS,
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
          role:
            "owner",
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
              ? "sunset"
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
                      "sunset",
                    colors: [
                      ...BORING_AVATAR_COLORS,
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

  return (
    <div className="relative min-h-screen bg-white text-[#414141]">
      <div className="sticky inset-x-0 top-0 z-50">
        <ProgressLine step={1} />
      </div>

      <div className="flex min-h-screen bg-white">
        <div className="flex min-w-0 flex-grow flex-col">
          <div className="sticky top-[3px] z-40 shrink-0 border-b border-black/[0.03] bg-white/95 px-8 pb-0 pt-8 backdrop-blur-sm">
            <BanticoWordmark />
          </div>

          <div className="flex-1 px-8">
            <div className="mx-auto flex min-h-full w-full max-w-sm flex-col justify-center py-12">
              <button
                type="button"
                onClick={() =>
                  router.push(
                    "/signup",
                  )
                }
                className="mb-8 inline-flex w-fit items-center gap-1.5 text-[13px] font-medium text-[#69707D] transition hover:text-[#414141]"
              >
                <ArrowLeft className="h-4 w-4" />
                Back
              </button>

              <h1 className="text-[26px] font-semibold tracking-[-0.03em] text-[#414141]">
                Tell us about you
              </h1>

              <p className="mt-2 text-[13px] leading-5 text-[#777B79]">
                This profile will represent you as the owner of your Organisation and Workspace.
              </p>

              <div className="mt-8 flex items-center gap-4">
                <div className="relative h-[72px] w-[72px] shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      setImageModalOpen(
                        true,
                      )
                    }
                    className="grid h-[72px] w-[72px] place-items-center overflow-hidden rounded-full border border-[#D9DDDB] bg-[#F7F7F8] transition hover:border-[#C4C1FF]"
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
                        size={72}
                        name={selectedAvatar.seed}
                        colors={BORING_AVATAR_COLORS}
                        variant="sunset"
                      />
                    ) : (
                      <span className="grid h-full w-full place-items-center bg-white text-[#9A9E9C]">
                        <ImageIcon className="h-5 w-5" />
                      </span>
                    )}
                  </button>

                </div>

                <div>
                  <div className="text-[13px] font-medium text-[#414141]">
                    Profile image
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      setImageModalOpen(
                        true,
                      )
                    }
                    className="mt-1 text-[12px] font-medium text-[#7A74FF] transition hover:text-[#6B64F5]"
                  >
                    Upload or choose avatar
                  </button>
                </div>
              </div>

              <div className="mt-8 space-y-5">
                <div>
                  <label
                    htmlFor="firstName"
                    className="mb-2 block text-[13px] font-normal text-[#666A68]"
                  >
                    First name
                  </label>

                  <input
                    id="firstName"
                    type="text"
                    autoComplete="given-name"
                    value={
                      firstName
                    }
                    onChange={(
                      event,
                    ) =>
                      setFirstName(
                        event.target
                          .value,
                      )
                    }
                    placeholder="Alex"
                    className="h-[38px] w-full rounded-md border border-[#D9DDDB] bg-white px-3 text-[13px] text-[#414141] outline-none transition placeholder:text-[#ADB1AF] hover:border-[#C2C0F9] focus:border-[#C2C0F9] focus:ring-1 focus:ring-[#7A74FF]/15"
                  />
                </div>

                <div>
                  <label
                    htmlFor="lastName"
                    className="mb-2 block text-[13px] font-normal text-[#666A68]"
                  >
                    Last name
                  </label>

                  <input
                    id="lastName"
                    type="text"
                    autoComplete="family-name"
                    value={
                      lastName
                    }
                    onChange={(
                      event,
                    ) =>
                      setLastName(
                        event.target
                          .value,
                      )
                    }
                    placeholder="Morgan"
                    className="h-[38px] w-full rounded-md border border-[#D9DDDB] bg-white px-3 text-[13px] text-[#414141] outline-none transition placeholder:text-[#ADB1AF] hover:border-[#C2C0F9] focus:border-[#C2C0F9] focus:ring-1 focus:ring-[#7A74FF]/15"
                  />
                </div>

                <div>
                  <div className="mb-2 text-[13px] font-normal text-[#666A68]">
                    Role
                  </div>

                  <div className="flex h-[38px] w-full items-center justify-between rounded-md  bg-[#fafafa] px-3">
                    <span className="text-[13px] text-[#414141]">
                      Owner
                    </span>

                    <span className="rounded-[5px] border-1 border-[#CED5CD] bg-[#EAF2E9] px-2 py-0.5 text-[10px] font-medium text-[#2E5626]">
                      Organisation owner
                    </span>
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={
                  saveOwnerAndContinue
                }
                disabled={
                  !canContinue ||
                  isSaving
                }
                className="mt-8 flex h-[36px] w-full items-center justify-center rounded-md bg-[#918DEF] text-[12px] font-semibold text-white transition hover:bg-[#7A74FF] disabled:cursor-not-allowed disabled:bg-[#C9C7DA]"
              >
                Continue
              </button>
            </div>
          </div>

          <footer className="flex w-full flex-col items-center justify-between gap-5 px-8 pb-8 pt-4 text-[12px] text-[#777B79] lg:flex-row">
            <div />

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

              <div className="my-5 flex items-center gap-3">
                <div className="h-px flex-1 bg-[#ECEDEF]" />
                <span className="text-[11px] text-[#9A9E9C]">
                  or
                </span>
                <div className="h-px flex-1 bg-[#ECEDEF]" />
              </div>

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
                      }}
                      className={`grid aspect-square place-items-center overflow-hidden rounded-lg border bg-white transition ${
                        selectedAvatarId ===
                          avatar.id &&
                        !profileImage
                          ? "border-[#7A74FF] ring-2 ring-[#7A74FF]/15"
                          : "border-[#E5E7E6] hover:border-[#C9C6FF]"
                      }`}
                      aria-label={`Choose avatar ${avatar.id}`}
                    >
                      <Avatar
                        size={44}
                        name={
                          avatar.seed
                        }
                        colors={
                          BORING_AVATAR_COLORS
                        }
                        variant="sunset"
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