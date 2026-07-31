"use client";

import {
  type ChangeEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useRouter } from "next/navigation";
import { getAuth, onAuthStateChanged, type User } from "firebase/auth";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  serverTimestamp,
  setDoc,
  writeBatch,
} from "firebase/firestore";

import { app, db } from "../../../lib/firebaseClient";
import ActionCenterClient from "../overflow/DashboardClient";

type FirstAction = "search" | "sequence" | "explore";

type WorkspaceDraft = {
  name: string;
  domain: string;
  logoFile: File | null;
  inviteEmails: string[];
  firstAction?: FirstAction;
};

type WorkspaceSetupModalProps = {
  email?: string;
  initialWorkspaceName?: string;
  initialDomain?: string;
  initialLogoUrl?: string;
  onBack?: () => void;
  onClose?: () => void;
  onCreateWorkspace?: (workspace: WorkspaceDraft) => Promise<void> | void;
};

type Stage = "setup" | "create" | "invite" | "first-action";
type OnboardingGateState = "checking" | "show" | "hide";

function isActiveStatus(value: unknown) {
  const status = String(value ?? "active").trim().toLowerCase();

  return (
    status !== "inactive" &&
    status !== "deleted" &&
    status !== "removed"
  );
}

async function markWorkspaceSetupCompleted(user: User) {
  await setDoc(
    doc(db, "users", user.uid),
    {
      email: user.email ?? "",
      onboarding: {
        workspaceSetupCompleted: true,
        workspaceSetupCompletedAt: serverTimestamp(),
      },
    },
    { merge: true },
  );
}

export default function DashboardPage() {
  const router = useRouter();
  const auth = useMemo(() => getAuth(app), []);

  const [gateState, setGateState] =
    useState<OnboardingGateState>("checking");
  const [currentUser, setCurrentUser] = useState<User | null>(null);

  useEffect(() => {
    let cancelled = false;

    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (!user) {
        if (!cancelled) {
          setCurrentUser(null);
          setGateState("hide");
        }
        return;
      }

      if (!cancelled) {
        setCurrentUser(user);
        setGateState("checking");
      }

      try {
        const userRef = doc(db, "users", user.uid);
        const businessRef = doc(db, "businesses", user.uid);
        const membershipsRef = collection(
          db,
          "users",
          user.uid,
          "WorkspaceMemberships",
        );

        const [userSnapshot, businessSnapshot, membershipsSnapshot] =
          await Promise.all([
            getDoc(userRef),
            getDoc(businessRef),
            getDocs(membershipsRef),
          ]);

        if (cancelled) return;

        const userData = userSnapshot.exists()
          ? userSnapshot.data()
          : undefined;

        const workspaceSetupCompleted =
          userData?.onboarding?.workspaceSetupCompleted === true;

        const hasActiveBusiness =
          businessSnapshot.exists() &&
          isActiveStatus(businessSnapshot.data().status);

        const hasActiveWorkspaceMembership = membershipsSnapshot.docs.some(
          (membershipDocument) =>
            isActiveStatus(membershipDocument.data().status),
        );

        const isExistingBanticoUser =
          workspaceSetupCompleted ||
          hasActiveBusiness ||
          hasActiveWorkspaceMembership;

        if (isExistingBanticoUser) {
          setGateState("hide");

          if (!workspaceSetupCompleted) {
            void markWorkspaceSetupCompleted(user).catch((error) => {
              console.error(
                "Could not migrate the existing user's onboarding status:",
                error,
              );
            });
          }

          return;
        }

        setGateState("show");
      } catch (error) {
        console.error("Could not check Bantico onboarding status:", error);

        if (!cancelled) {
          // Never block an existing user's dashboard because a check failed.
          setGateState("hide");
        }
      }
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [auth]);

  const createWorkspace = async (workspace: WorkspaceDraft) => {
    if (!currentUser) {
      throw new Error("You must be signed in to create a workspace.");
    }

    const workspaceRef = doc(collection(db, "workspaces"));
    const ownerMembershipRef = doc(
      db,
      "workspaces",
      workspaceRef.id,
      "members",
      currentUser.uid,
    );
    const userMembershipRef = doc(
      db,
      "users",
      currentUser.uid,
      "WorkspaceMemberships",
      workspaceRef.id,
    );
    const userRef = doc(db, "users", currentUser.uid);

    const batch = writeBatch(db);

    batch.set(workspaceRef, {
      name: workspace.name,
      domain: workspace.domain,
      ownerUid: currentUser.uid,
      status: "active",
      firstAction: workspace.firstAction ?? null,
      pendingInviteEmails: workspace.inviteEmails,
      logoFileName: workspace.logoFile?.name ?? null,
      logoFileType: workspace.logoFile?.type ?? null,
      logoFileSize: workspace.logoFile?.size ?? null,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(ownerMembershipRef, {
      userId: currentUser.uid,
      email: currentUser.email ?? "",
      role: "owner",
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(userMembershipRef, {
      businessId: workspaceRef.id,
      ownerUid: currentUser.uid,
      role: "owner",
      status: "active",
      accessScope: "all_projects",
      projectIds: [],
      defaultProjectId: "",
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(
      userRef,
      {
        email: currentUser.email ?? "",
        onboarding: {
          workspaceSetupCompleted: true,
          workspaceSetupCompletedAt: serverTimestamp(),
          workspaceId: workspaceRef.id,
        },
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );

    await batch.commit();

    setGateState("hide");
    router.replace(
      `/dashboard?workspaceId=${encodeURIComponent(workspaceRef.id)}`,
    );
  };

  return (
    <>
      <ActionCenterClient />

      {gateState === "show" && currentUser ? (
        <WorkspaceSetupModal
          email={currentUser.email ?? ""}
          onCreateWorkspace={createWorkspace}
          onClose={() => setGateState("hide")}
        />
      ) : null}
    </>
  );
}

function WorkspaceSetupModal({
  email = "",
  initialWorkspaceName = "Outsales",
  initialDomain,
  initialLogoUrl,
  onBack,
  onClose,
  onCreateWorkspace,
}: WorkspaceSetupModalProps) {
  const fallbackDomain = useMemo(
    () => initialDomain || email.split("@")[1] || "company.com",
    [email, initialDomain],
  );

  const [stage, setStage] = useState<Stage>("setup");
  const [workspaceName, setWorkspaceName] = useState(initialWorkspaceName);
  const [companyDomain, setCompanyDomain] = useState(initialDomain ?? "");
  const [inviteEmails, setInviteEmails] = useState("");
  const [pendingInviteEmails, setPendingInviteEmails] = useState<string[]>([]);
  const [firstAction, setFirstAction] = useState<FirstAction | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(true);
  const [isClosing, setIsClosing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [uploadedLogoUrl, setUploadedLogoUrl] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!logoFile) {
      setUploadedLogoUrl(null);
      return;
    }

    const objectUrl = URL.createObjectURL(logoFile);
    setUploadedLogoUrl(objectUrl);

    return () => URL.revokeObjectURL(objectUrl);
  }, [logoFile]);

  const normalizedDomain = companyDomain
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/^www\./i, "")
    .split("/")[0];

  const logoUrl =
    uploadedLogoUrl ||
    initialLogoUrl ||
    `https://s2.googleusercontent.com/s2/favicons?domain=${encodeURIComponent(
      normalizedDomain || fallbackDomain,
    )}&sz=128`;

  const openCreateWorkspace = () => setStage("create");

  const handleBack = () => {
    if (stage === "first-action") {
      setStage("invite");
      return;
    }

    if (stage === "invite") {
      setStage("create");
      return;
    }

    if (stage === "create") {
      setStage("setup");
      return;
    }

    onBack?.();
  };

  const handleLogoChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith("image/")) {
      event.target.value = "";
      return;
    }

    if (file.size > 10 * 1024 * 1024) {
      event.target.value = "";
      return;
    }

    setLogoFile(file);
  };

  const handleContinue = () => {
    if (!workspaceName.trim()) return;
    setStage("invite");
  };

  const openFirstAction = (includeInvites: boolean) => {
    const parsedInviteEmails = includeInvites
      ? Array.from(
          new Set(
            inviteEmails
              .split(/[\s,;]+/)
              .map((value) => value.trim())
              .filter(Boolean),
          ),
        )
      : [];

    setPendingInviteEmails(parsedInviteEmails);
    setStage("first-action");
  };

  const finishWorkspaceSetup = async () => {
    const name = workspaceName.trim();
    const domain = normalizedDomain.trim();

    if (!name || !firstAction || isSaving || isClosing) return;

    setIsSaving(true);

    try {
      await onCreateWorkspace?.({
        name,
        domain,
        logoFile,
        inviteEmails: pendingInviteEmails,
        firstAction,
      });

      setIsClosing(true);

      window.setTimeout(() => {
        setIsModalOpen(false);
        onClose?.();
      }, 220);
    } catch (error) {
      console.error("Could not finish workspace setup:", error);
      setIsSaving(false);
    }
  };

  const isSetup = stage === "setup";
  const isCreating = stage === "create";
  const isInviting = stage === "invite";
  const isChoosingFirstAction = stage === "first-action";
  const isExpanded = isCreating || isInviting;

  if (!isModalOpen) return null;

  return (
    <div
      className={`fixed inset-0 z-[999] flex items-center justify-center bg-black/10 backdrop-blur-[2px] transition-opacity duration-200 ${
        isClosing ? "pointer-events-none opacity-0" : "opacity-100"
      }`}
      role="dialog"
      aria-modal="true"
      aria-labelledby={
        isChoosingFirstAction
          ? "first-action-title"
          : isInviting
            ? "invite-team-title"
            : isCreating
              ? "create-workspace-title"
              : "workspace-setup-title"
      }
    >
      <div
        className="relative flex-none overflow-hidden rounded-lg bg-white/60 p-1 backdrop-blur-md"
        style={{
          width: isExpanded ? "1120px" : "778px",
          height: isExpanded ? "440px" : "367px",
          maxWidth: "calc(100vw - 32px)",
          maxHeight: "calc(100vh - 32px)",
          boxSizing: "border-box",
          flex: "0 0 auto",
          opacity: isClosing ? 0 : 1,
          transform: isClosing ? "scale(0.98)" : "scale(1)",
          transition:
            "width 700ms cubic-bezier(0.22, 1, 0.36, 1), height 700ms cubic-bezier(0.22, 1, 0.36, 1), transform 220ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease",
          willChange: "width, height, transform, opacity",
        }}
      >
        <div className="flex h-full w-full flex-col overflow-hidden rounded-[8px] border border-[#eeeeee] bg-white">
          <div className="h-full min-h-0 w-full">
            <div className="flex h-full min-h-0 w-full">
              <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden bg-white">
                <section
                  aria-hidden={!isSetup}
                  className={`absolute inset-0 overflow-y-auto transition-[opacity,transform] duration-[360ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
                    isSetup
                      ? "translate-x-0 opacity-100"
                      : "pointer-events-none -translate-x-5 opacity-0"
                  }`}
                >
                  <div className="w-full px-6 pb-4 pt-6">
                    <div className="space-y-4">
                      <div>
                        <h2
                          id="workspace-setup-title"
                          className="mb-1 text-left text-lg font-medium text-[#171717]"
                        >
                          Workspace Setup
                        </h2>
                        <p className="mb-7 text-xs text-[#737373]">
                          Join an existing workspace or create a new one.
                        </p>
                      </div>

                      <div className="space-y-3">
                        <div className="w-full rounded-md border border-[#e5e7eb] bg-[#fafafa] p-3 text-xs leading-[17px] text-[#737373]">
                          <span className="font-medium text-[#262626]">
                            Looking for your team?
                          </span>{" "}
                          Ask a teammate to invite{" "}
                          <span className="font-medium text-[#262626]">
                            {email}
                          </span>{" "}
                          from their workspace settings.
                        </div>

                        <div className="flex items-center gap-3 py-1">
                          <div className="h-px flex-1 bg-[#e5e7eb]" />
                          <span className="text-xs text-[#a3a3a3]">or</span>
                          <div className="h-px flex-1 bg-[#e5e7eb]" />
                        </div>

                        <button
                          type="button"
                          onClick={openCreateWorkspace}
                          className="flex w-full items-center gap-2 rounded-md border border-[#e5e7eb] bg-white p-2 text-left text-xs text-[#737373] transition-colors duration-200 hover:bg-[#fafafa]"
                        >
                          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[4px] bg-[#f5f5f5]">
                            <svg
                              className="h-3.5 w-3.5 text-[#a3a3a3]"
                              fill="none"
                              viewBox="0 0 24 24"
                              stroke="currentColor"
                            >
                              <path
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                strokeWidth="2"
                                d="M12 4v16m8-8H4"
                              />
                            </svg>
                          </span>

                          <span className="flex-1">
                            <span className="mb-0.5 block font-medium text-[#262626]">
                              Create a new workspace
                            </span>
                            <span className="block">
                              Set up a new organization for your team
                            </span>
                          </span>

                          <svg
                            className="h-4 w-4 shrink-0 text-[#a3a3a3]"
                            fill="none"
                            viewBox="0 0 24 24"
                            stroke="currentColor"
                          >
                            <path
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              strokeWidth="2"
                              d="M9 5l7 7-7 7"
                            />
                          </svg>
                        </button>
                      </div>

                      <div className="!mt-8 flex justify-between border-t border-[#e5e7eb] pt-4">
                        <button
                          type="button"
                          onClick={handleBack}
                          className="inline-flex items-center justify-center rounded-[4px] border border-[#e5e7eb] bg-white px-3 py-1.5 text-xs text-[#262626] transition-colors hover:bg-[#fafafa]"
                        >
                          Back
                        </button>

                        <button
                          type="button"
                          onClick={openCreateWorkspace}
                          className="inline-flex items-center justify-center rounded-[4px] border border-[#7A74FF] bg-[#7A74FF] px-4 py-1.5 text-xs font-normal text-white transition-all duration-300 hover:brightness-95 active:scale-[0.98]"
                        >
                          Create new workspace
                        </button>
                      </div>
                    </div>
                  </div>
                </section>

                <section
                  aria-hidden={!isCreating}
                  className={`absolute inset-0 overflow-y-auto transition-[opacity,transform] duration-[420ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
                    isCreating
                      ? "translate-x-0 opacity-100 delay-75"
                      : isInviting || isChoosingFirstAction
                        ? "pointer-events-none -translate-x-5 opacity-0"
                        : "pointer-events-none translate-x-5 opacity-0"
                  }`}
                >
                  <div className="w-full px-6 pb-4 pt-6">
                    <div className="space-y-4">
                      <div>
                        <h2
                          id="create-workspace-title"
                          className="mb-1 text-left text-lg font-medium text-[#171717]"
                        >
                          Create your workspace
                        </h2>
                        <p className="mb-7 text-xs text-[#737373]">
                          Set up your organization workspace.
                        </p>
                      </div>

                      <div className="space-y-3">
                        <div className="flex items-start gap-3">
                          <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            className="group flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-md border border-dashed border-[#e5e7eb] bg-white transition-colors hover:border-[#7A74FF] hover:bg-[#fff]"
                            aria-label="Change workspace image"
                          >
                            <img
                              src={logoUrl}
                              alt="Workspace logo"
                              className="h-full w-full object-cover"
                            />
                          </button>

                          <div className="flex-1">
                            <button
                              type="button"
                              onClick={() => fileInputRef.current?.click()}
                              className="rounded-md border border-[#e5e7eb] bg-white px-3 py-1.5 text-xs font-medium text-[#262626] transition-colors hover:bg-[#fafafa]"
                            >
                              Change image
                            </button>
                            <p className="mt-1 text-xs text-[#737373]">
                              Recommended size: 1:1, up to 10MB.
                            </p>
                          </div>

                          <input
                            ref={fileInputRef}
                            type="file"
                            accept="image/*"
                            className="hidden"
                            onChange={handleLogoChange}
                          />
                        </div>

                        <div>
                          <label
                            htmlFor="organizationName"
                            className="mb-1 block text-xs font-medium text-[#737373]"
                          >
                            Workspace name
                          </label>
                          <input
                            type="text"
                            id="organizationName"
                            placeholder="Organization name"
                            value={workspaceName}
                            onChange={(event) => setWorkspaceName(event.target.value)}
                            className="h-[38px] w-full rounded-md border border-[#e5e7eb] bg-white px-3 py-0 text-[13px] leading-[18px] text-[#262626] outline-none transition duration-200 placeholder:text-[#a3a3a3] hover:border-[#7A74FF] focus:border-[#7A74FF]"
                          />
                        </div>

                        <div>
                          <label
                            htmlFor="companyDomain"
                            className="mb-1 block text-xs font-medium text-[#737373]"
                          >
                            Website or portfolio (optional)
                          </label>
                          <input
                            type="text"
                            id="companyDomain"
                            placeholder="yourwebsite.com"
                            autoCapitalize="none"
                            autoCorrect="off"
                            autoComplete="url"
                            inputMode="url"
                            spellCheck={false}
                            value={companyDomain}
                            onChange={(event) => setCompanyDomain(event.target.value)}
                            className="h-[38px] w-full rounded-md border border-[#e5e7eb] bg-white px-3 py-0 text-[13px] leading-[18px] text-[#262626] outline-none transition duration-200 placeholder:text-[#a3a3a3] hover:border-[#7A74FF] focus:border-[#7A74FF]"
                          />
                        </div>
                      </div>

                      <div className="!mt-8 flex justify-between border-t border-[#e5e7eb] pt-4">
                        <button
                          type="button"
                          onClick={handleBack}
                          className="inline-flex items-center justify-center rounded-[4px] border border-[#e5e7eb] bg-white px-3 py-1.5 text-xs text-[#262626] transition-all duration-300 hover:bg-[#fafafa] active:scale-[0.98]"
                        >
                          Back
                        </button>

                        <button
                          type="button"
                          onClick={handleContinue}
                          disabled={!workspaceName.trim()}
                          className="inline-flex items-center justify-center rounded-[4px] border border-[#7A74FF] bg-[#7A74FF] px-4 py-1.5 text-xs font-normal text-white transition-all duration-300 hover:brightness-95 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          Continue 
                        </button>
                      </div>
                    </div>
                  </div>
                </section>

                <section
                  aria-hidden={!isInviting}
                  className={`absolute inset-0 overflow-y-auto transition-[opacity,transform] duration-[420ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
                    isInviting
                      ? "translate-x-0 opacity-100 delay-75"
                      : isChoosingFirstAction
                        ? "pointer-events-none -translate-x-5 opacity-0"
                        : "pointer-events-none translate-x-5 opacity-0"
                  }`}
                >
                  <div className="w-full px-6 pb-4 pt-6">
                    <div className="w-full max-w-full space-y-4 overflow-hidden">
                      <div>
                        <h2
                          id="invite-team-title"
                          className="mb-1 text-left text-lg font-medium text-[#171717]"
                        >
                          Invite your team
                        </h2>
                        <p className="mb-7 text-xs text-[#737373]">
                          Collaborate with your team by inviting them to your workspace.
                        </p>
                      </div>

                      <div className="w-full max-w-full space-y-3">
                        <div className="w-full">
                          <label
                            htmlFor="inviteEmails"
                            className="mb-1 block text-xs font-medium text-[#737373]"
                          >
                            Email addresses
                          </label>

                          <div className="relative min-h-[72px] w-full max-w-full cursor-text rounded-md border border-[#e5e7eb] bg-white transition-colors hover:border-[#7A74FF] focus-within:border-[#7A74FF]">
                            <div className="flex w-full flex-wrap items-start gap-1 p-2">
                              <input
                                id="inviteEmails"
                                type="text"
                                inputMode="email"
                                autoCapitalize="none"
                                autoCorrect="off"
                                spellCheck={false}
                                placeholder="teammate@gmail.com"
                                value={inviteEmails}
                                onChange={(event) => setInviteEmails(event.target.value)}
                                className="min-w-[120px] flex-1 bg-transparent px-1 py-1 text-sm font-normal text-[#262626] outline-none placeholder:text-[#a3a3a3]"
                              />
                            </div>
                          </div>
                        </div>
                      </div>

                      <div className="!mt-8 flex justify-between space-x-2 border-t border-[#e5e7eb] pt-4">
                        <button
                          type="button"
                          onClick={handleBack}
                          className="inline-flex items-center justify-center whitespace-nowrap rounded-[4px] border border-[#e5e7eb] bg-white px-3 py-1.5 text-xs text-[#262626] transition-all duration-300 hover:bg-[#fafafa] active:scale-[0.98]"
                        >
                          Back
                        </button>

                        <div className="flex space-x-2">
                          <button
                            type="button"
                            onClick={() => openFirstAction(false)}
                            className="inline-flex items-center justify-center whitespace-nowrap rounded-[4px] border border-[#e5e7eb] bg-white px-3 py-1.5 text-xs text-[#262626] transition-all duration-300 hover:bg-[#fafafa] active:scale-[0.98]"
                          >
                            Skip
                          </button>

                          <button
                            type="button"
                            onClick={() => openFirstAction(true)}
                            className="inline-flex items-center justify-center whitespace-nowrap rounded-[4px] border border-[#7A74FF] bg-[#7A74FF] px-4 py-1.5 text-xs font-normal text-white transition-all duration-300 hover:brightness-95 active:scale-[0.98]"
                          >
                            Continue
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                </section>

                <section
                  aria-hidden={!isChoosingFirstAction}
                  className={`absolute inset-0 overflow-y-auto transition-[opacity,transform] duration-[420ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
                    isChoosingFirstAction
                      ? "translate-x-0 opacity-100 delay-75"
                      : "pointer-events-none translate-x-5 opacity-0"
                  }`}
                >
                  <div className="w-full px-6 pb-4 pt-6">
                    <div className="space-y-4">
                      <div>
                        <h2
                          id="first-action-title"
                          className="mb-1 text-left text-lg font-medium text-[#171717]"
                        >
                          What would you like to do first?
                        </h2>
                        <p className="mb-7 text-xs text-[#737373]">
                          Choose how you&apos;d like to get started.
                        </p>
                      </div>

                      <div className="space-y-2">
                        <FirstActionOption
                          selected={firstAction === "search"}
                          onClick={() => setFirstAction("search")}
                          title="Run my first search"
                          description="Find potential clients in ~30 seconds"
                          icon="search"
                        />
                        <FirstActionOption
                          selected={firstAction === "sequence"}
                          onClick={() => setFirstAction("sequence")}
                          title="Make my first sequence"
                          description="Draft and send personalized outreach"
                          icon="sequence"
                        />
                        <FirstActionOption
                          selected={firstAction === "explore"}
                          onClick={() => setFirstAction("explore")}
                          title="Explore on my own"
                          description="Explore Bantico at your own pace"
                          icon="explore"
                        />
                      </div>

                      <div className="!mt-8 flex justify-between border-t border-[#e5e7eb] pt-4">
                        <button
                          type="button"
                          onClick={handleBack}
                          className="inline-flex items-center justify-center whitespace-nowrap rounded-[4px] border border-[#e5e7eb] bg-white px-3 py-1.5 text-xs text-[#262626] transition-all duration-300 hover:bg-[#fafafa] active:scale-[0.98]"
                        >
                          Back
                        </button>

                        <button
                          type="button"
                          onClick={finishWorkspaceSetup}
                          disabled={!firstAction || isClosing || isSaving}
                          className="inline-flex items-center justify-center whitespace-nowrap rounded-[4px] border border-[#7A74FF] bg-[#7A74FF] px-4 py-1.5 text-xs font-normal text-white transition-all duration-300 hover:brightness-95 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          Continue
                        </button>
                      </div>
                    </div>
                  </div>
                </section>
              </div>

              <WorkspacePreview
                stage={stage}
                workspaceName={workspaceName}
                logoUrl={logoUrl}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function FirstActionOption({
  selected,
  onClick,
  title,
  description,
  icon,
}: {
  selected: boolean;
  onClick: () => void;
  title: string;
  description: string;
  icon: FirstAction;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={`flex w-full items-center gap-2 rounded-md border p-2 text-left text-xs transition-all duration-200 ${
        selected
          ? "border-[#7A74FF] bg-[#fff] text-[#625DDF] shadow-[0_0_0_2px_rgba(122,116,255,0.08)]"
          : "border-[#e5e7eb] bg-[#fafafa] text-[#737373] hover:border-[#C5C2FF] hover:bg-[#F8F7FF]"
      }`}
    >
      <span
        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-[4px] transition-colors duration-200 ${
          selected ? "bg-white text-[#7A74FF]" : "bg-[#f5f5f5] text-[#a3a3a3]"
        }`}
      >
        {icon === "search" ? (
          <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M12.875 17.475C12.875 14.9345 14.9345 12.875 17.475 12.875C20.0155 12.875 22.075 14.9345 22.075 17.475C22.075 18.3798 21.8137 19.2237 21.3626 19.9351L22.5859 21.1717C22.9743 21.5643 22.9709 22.1975 22.5783 22.5859C22.1857 22.9743 21.5525 22.9709 21.1641 22.5783L19.9512 21.3523C19.2364 21.8098 18.3867 22.075 17.475 22.075C14.9345 22.075 12.875 20.0155 12.875 17.475ZM17.475 14.875C16.0391 14.875 14.875 16.0391 14.875 17.475C14.875 18.9109 16.0391 20.075 17.475 20.075C18.9109 20.075 20.075 18.9109 20.075 17.475C20.075 16.0391 18.9109 14.875 17.475 14.875Z" fill="currentColor" fillRule="evenodd" />
            <path d="M5.62535 6.375C5.62535 3.4755 7.97586 1.125 10.8754 1.125C13.7748 1.125 16.1254 3.4755 16.1254 6.375C16.1254 9.27449 13.7748 11.625 10.8754 11.625C7.97586 11.625 5.62535 9.27449 5.62535 6.375Z" fill="currentColor" />
            <path d="M12.4799 13.2375C12.7089 13.2698 12.8022 13.5469 12.6601 13.7293C11.8547 14.7631 11.375 16.063 11.375 17.475C11.375 18.9003 11.8638 20.2114 12.683 21.2499C13.2283 21.9411 13.5009 22.2868 13.4189 22.4559C13.3369 22.625 12.9393 22.625 12.144 22.625H6.46604C4.64774 22.625 3.24195 21.7306 2.0705 20.6146C1.39149 19.9677 1.05302 19.2396 1.13783 18.4638C1.21757 17.7342 1.65623 17.1387 2.1179 16.6868C2.85606 15.9643 3.93357 15.3564 4.64639 14.9543C4.80901 14.8625 4.95275 14.7814 5.06904 14.7122C6.37389 13.9352 7.80596 13.4441 9.27043 13.2375C10.3343 13.0875 11.4161 13.0875 12.4799 13.2375Z" fill="currentColor" />
          </svg>
        ) : icon === "sequence" ? (
          <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M21.5973 2.54257C21.1299 2.03918 20.397 1.85063 19.6968 1.78314C18.9611 1.71223 18.08 1.75939 17.1313 1.88382C15.2288 2.13337 12.9302 2.71102 10.7222 3.42176C8.51281 4.13295 6.35914 4.98865 4.74626 5.80847C3.94355 6.21648 3.24734 6.62932 2.74121 7.02586C2.48919 7.22331 2.25922 7.436 2.08623 7.66237C1.92123 7.87829 1.74764 8.18549 1.75002 8.55582C1.75629 9.5279 2.41829 10.2149 3.12327 10.676C3.84284 11.1467 4.77998 11.5014 5.71161 11.7792C6.65324 12.06 7.64346 12.2776 8.49473 12.454C8.55052 12.4655 8.66203 12.4886 8.79867 12.5168C9.31323 12.6231 9.57051 12.6763 9.81237 12.6039C10.0542 12.5315 10.2402 12.3456 10.612 11.9737L14.2929 8.29289C14.6834 7.90237 15.3166 7.90237 15.7071 8.29289C16.0976 8.68342 16.0976 9.31659 15.7071 9.70711L12.2745 13.1397C11.8954 13.5188 11.7059 13.7083 11.6342 13.9543C11.5624 14.2003 11.6203 14.4614 11.736 14.9837C12.1844 17.0084 12.5738 18.6815 12.9623 19.8071C13.1892 20.4645 13.4445 21.0336 13.7678 21.4533C14.1052 21.8913 14.5642 22.2222 15.1683 22.2489C15.5444 22.2655 15.8571 22.0938 16.0715 21.9344C16.2975 21.7666 16.51 21.5414 16.7071 21.2953C17.1031 20.8005 17.5192 20.1159 17.9332 19.3247C18.7652 17.7347 19.6462 15.6028 20.3917 13.4096C21.1368 11.2173 21.7577 8.9306 22.0568 7.0301C22.206 6.0823 22.2798 5.20207 22.2388 4.46477C22.1999 3.76556 22.0509 3.03106 21.5973 2.54257Z" fill="currentColor" />
          </svg>
        ) : (
          <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M10.3849 9.07718C10.8947 9.2896 11.1358 9.87507 10.9233 10.3849L5.92334 22.3849C5.71092 22.8947 5.12545 23.1358 4.61565 22.9233C4.10584 22.7109 3.86477 22.1254 4.07718 21.6156L9.07718 9.61565C9.2896 9.10584 9.87507 8.86477 10.3849 9.07718ZM13.6156 9.07718C14.1254 8.86477 14.7109 9.10584 14.9233 9.61565L19.9233 21.6156C20.1358 22.1254 19.8947 22.7109 19.3849 22.9233C18.8751 23.1358 18.2896 22.8947 18.0772 22.3849L13.0772 10.3849C12.8648 9.87507 13.1058 9.2896 13.6156 9.07718Z" fill="currentColor" fillRule="evenodd" />
            <path d="M12 1C12.5523 1 13 1.44772 13 2V4C13 4.55228 12.5523 5 12 5C11.4477 5 11 4.55228 11 4V2C11 1.44772 11.4477 1 12 1Z" fill="currentColor" />
            <path d="M8.25 7C8.25 4.92893 9.92893 3.25 12 3.25C14.0711 3.25 15.75 4.92893 15.75 7C15.75 9.07107 14.0711 10.75 12 10.75C9.92893 10.75 8.25 9.07107 8.25 7Z" fill="currentColor" />
            <path d="M2.45028 12.1648C2.91159 11.8612 3.53172 11.989 3.83539 12.4503C5.65982 15.2219 8.64882 17.0001 12.0001 17.0001C15.3514 17.0001 18.3404 15.2219 20.1648 12.4503C20.4685 11.989 21.0886 11.8612 21.5499 12.1648C22.0113 12.4685 22.1391 13.0886 21.8354 13.5499C19.6783 16.8268 16.0895 19.0001 12.0001 19.0001C7.91077 19.0001 4.32188 16.8268 2.16484 13.5499C1.86117 13.0886 1.98897 12.4685 2.45028 12.1648Z" fill="currentColor" />
          </svg>
        )}
      </span>

      <span className="flex-1">
        <span className={`mb-0.5 block text-xs font-medium ${selected ? "text-[#4E49C7]" : "text-[#262626]"}`}>
          {title}
        </span>
        <span className="block text-xs">{description}</span>
      </span>

      <span
        className={`h-3.5 w-3.5 shrink-0 rounded-full border transition-all duration-200 ${
          selected
            ? "border-[4px] border-[#7A74FF] bg-white"
            : "border-[#d4d4d4] bg-white"
        }`}
        aria-hidden="true"
      />
    </button>
  );
}

function WorkspacePreview({
  stage,
  workspaceName,
  logoUrl,
}: {
  stage: Stage;
  workspaceName: string;
  logoUrl: string;
}) {
  const isSetup = stage === "setup";
  const isCreating = stage === "create";
  const isInviting = stage === "invite";
  const isChoosingFirstAction = stage === "first-action";
  const previewWidth = isCreating ? 563 : 317;

  return (
    <div className="flex-shrink-0 flex-grow-0 overflow-hidden py-2 whitespace-nowrap pr-2" style={{
      width: `${previewWidth}px`,
      minWidth: `${previewWidth}px`,
      maxWidth: `${previewWidth}px`,
      opacity: "1",
      boxSizing: "border-box",
      flex: `0 0 ${previewWidth}px`,
      transition:
        "width 700ms cubic-bezier(0.22, 1, 0.36, 1), min-width 700ms cubic-bezier(0.22, 1, 0.36, 1), max-width 700ms cubic-bezier(0.22, 1, 0.36, 1), flex-basis 700ms cubic-bezier(0.22, 1, 0.36, 1)",
      willChange: "width, flex-basis",
    }}><div className="flex items-center justify-center h-full border rounded-md bg-bg-default border-border-default"><div className="relative h-full w-full overflow-hidden rounded-[inherit] bg-bg-default" aria-hidden="true"><div className="absolute left-0 top-0 z-10 h-[620px] w-[900px] origin-top-left overflow-hidden rounded-lg border border-border-default bg-white shadow-[0_14px_50px_rgba(0,0,0,0.035)]" style={{
    transform: isInviting
      ? "translateX(-759px) translateY(24px) scale(1.16)"
      : isCreating
        ? "translateX(24px) translateY(24px) scale(1.16)"
        : isSetup || isChoosingFirstAction
          ? "translateX(24px) translateY(24px) scale(0.56)"
          : "translateX(24px) translateY(24px) scale(0.56)",
    transition: "transform 700ms cubic-bezier(0.22, 1, 0.36, 1)",
    willChange: "transform",
  }}><div className="flex h-full w-full text-neutral-300"><aside className="relative flex w-[168px] shrink-0 flex-col border-r border-border-default/60 bg-neutral-50/30 p-2"><div className="-mx-2 -mt-2 mb-1.5 flex shrink-0 items-center gap-1.5 border-b border-border-default/60 px-2" style={{ height: "39px" }}><div className="flex h-6 min-w-0 shrink-0 items-center rounded-[5px] border bg-white pl-1 pr-1.5" style={{
    width: isCreating ? "84px" : "96px",
    borderColor: isCreating ? "rgb(212, 212, 212)" : "rgb(238, 238, 238)",
    boxShadow: isCreating
      ? "rgba(163, 163, 163, 0.08) 0px 0px 0px 3px, rgba(0, 0, 0, 0.024) 0px 6px 18px"
      : "rgba(0, 0, 0, 0.016) 0px 1px 2px",
    transition: "width 500ms cubic-bezier(0.22, 1, 0.36, 1), border-color 300ms ease, box-shadow 400ms ease",
  }}><div className="relative flex h-4 w-4 shrink-0 items-center justify-center overflow-hidden rounded-[3px]"><div className="absolute inset-0 bg-neutral-100" style={{
    opacity: isCreating ? 0 : 1,
    transition: "opacity 260ms ease",
  }}></div><div className="absolute inset-0" style={{
    opacity: isCreating ? 1 : 0,
    transform: isCreating ? "scale(1)" : "scale(0.82)",
    transition: "opacity 300ms ease 100ms, transform 500ms cubic-bezier(0.22, 1, 0.36, 1)",
  }}><img src={logoUrl} alt="" loading="eager" fetchPriority="high" className="h-full w-full object-cover" /></div></div><div className="relative ml-1.5 h-3 min-w-0 flex-1 overflow-hidden"><div className="absolute inset-y-0 left-0 flex items-center" style={{
    opacity: isCreating ? 0 : 1,
    transition: "opacity 220ms ease",
  }}><span className="h-1.5 w-12 rounded-full bg-neutral-100"></span></div><div className="absolute inset-0 flex items-center overflow-hidden whitespace-nowrap text-left text-[10px] font-medium text-neutral-500" style={{
    opacity: isCreating ? 1 : 0,
    transform: isCreating ? "translateX(0)" : "translateX(-4px)",
    transition: "opacity 300ms ease 120ms, transform 450ms cubic-bezier(0.22, 1, 0.36, 1)",
  }}><span className="inline-block shrink-0">{workspaceName || "Workspace"}</span></div></div><svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="none" color="currentColor" className="shrink-0 text-neutral-300"><path d="M18.593,8.195 C19.038,8.522 19.133,9.148 18.805,9.593 C18.551,9.938 18.296,10.267 18.073,10.553 C17.628,11.124 17.014,11.888 16.348,12.656 C15.686,13.418 14.952,14.206 14.267,14.812 C13.925,15.114 13.572,15.391 13.228,15.599 C12.911,15.79 12.476,16 12,16 C11.524,16 11.088,15.79 10.772,15.599 C10.428,15.391 10.075,15.114 9.733,14.812 C9.048,14.206 8.314,13.418 7.652,12.656 C6.985,11.888 6.372,11.124 5.927,10.553 C5.703,10.267 5.449,9.938 5.195,9.593 C4.867,9.148 4.962,8.522 5.407,8.195 C5.586,8.063 5.794,8 6,8 L12,8 L18,8 C18.206,8 18.414,8.063 18.593,8.195 Z" fill="currentColor"></path></svg></div><svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" color="currentColor" className="ml-auto shrink-0 text-neutral-300"><path d="M12.093,6.805 C12.051,6.837 11.925,6.93 11.845,6.991 C11.684,7.112 11.454,7.287 11.178,7.503 C10.624,7.936 9.888,8.526 9.156,9.162 C8.418,9.802 7.706,10.469 7.187,11.057 C6.926,11.352 6.735,11.604 6.614,11.804 C6.557,11.9 6.527,11.964 6.513,12 C6.527,12.036 6.557,12.1 6.614,12.195 C6.735,12.395 6.926,12.647 7.187,12.942 C7.706,13.53 8.418,14.197 9.156,14.838 C9.888,15.474 10.624,16.064 11.178,16.496 C11.454,16.712 11.932,17.073 12.093,17.195 C12.538,17.522 12.633,18.148 12.305,18.593 C11.978,19.038 11.351,19.132 10.906,18.805 L10.903,18.802 C10.733,18.673 10.231,18.295 9.947,18.073 C9.376,17.628 8.612,17.014 7.844,16.348 C7.082,15.686 6.294,14.952 5.688,14.267 C5.386,13.925 5.109,13.572 4.901,13.228 C4.71,12.911 4.5,12.476 4.5,12 C4.5,11.524 4.71,11.088 4.901,10.772 C5.109,10.428 5.386,10.075 5.688,9.733 C6.294,9.048 7.082,8.314 7.844,7.652 C8.612,6.985 9.376,6.372 9.947,5.927 C10.233,5.703 10.472,5.521 10.639,5.395 C10.723,5.332 10.858,5.231 10.905,5.196 L10.906,5.195 C11.351,4.867 11.978,4.962 12.305,5.407 C12.633,5.851 12.538,6.477 12.093,6.805 Z" fill="currentColor"></path><path d="M18.951,5.107 C19.288,5.278 19.5,5.623 19.5,6 L19.5,18 C19.5,18.377 19.288,18.722 18.951,18.892 C18.614,19.062 18.211,19.029 17.907,18.805 L17.904,18.803 C17.856,18.767 17.722,18.667 17.639,18.605 C17.472,18.478 17.233,18.296 16.947,18.073 C16.376,17.628 15.612,17.014 14.844,16.348 C14.082,15.686 13.294,14.952 12.688,14.267 C12.386,13.925 12.109,13.572 11.901,13.228 C11.71,12.911 11.5,12.476 11.5,12 C11.5,11.524 11.71,11.088 11.901,10.772 C12.109,10.428 12.386,10.075 12.688,9.733 C13.294,9.048 14.082,8.314 14.844,7.652 C15.612,6.985 16.376,6.372 16.947,5.927 C17.233,5.703 17.472,5.521 17.64,5.395 C17.723,5.332 17.858,5.231 17.905,5.196 L17.907,5.195 C18.21,4.971 18.614,4.937 18.951,5.107 Z" fill="currentColor"></path></svg></div><div className="flex gap-1.5"><div className="flex h-6 min-w-0 flex-1 items-center gap-1.5 rounded-[5px] border border-border-default/60 bg-white px-1.5 text-neutral-300"><svg xmlns="http://www.w3.org/2000/svg" width="11" height="11" viewBox="0 0 24 24" fill="none" color="currentColor" className="shrink-0"><path d="M12.875 17.475C12.875 14.9345 14.9345 12.875 17.475 12.875C20.0155 12.875 22.075 14.9345 22.075 17.475C22.075 18.3798 21.8137 19.2237 21.3626 19.9351L22.5859 21.1717C22.9743 21.5643 22.9709 22.1975 22.5783 22.5859C22.1857 22.9743 21.5525 22.9709 21.1641 22.5783L19.9512 21.3523C19.2364 21.8098 18.3867 22.075 17.475 22.075C14.9345 22.075 12.875 20.0155 12.875 17.475ZM17.475 14.875C16.0391 14.875 14.875 16.0391 14.875 17.475C14.875 18.9109 16.0391 20.075 17.475 20.075C18.9109 20.075 20.075 18.9109 20.075 17.475C20.075 16.0391 18.9109 14.875 17.475 14.875Z" fill="currentColor" fillRule="evenodd"></path><path d="M5.62535 6.375C5.62535 3.4755 7.97586 1.125 10.8754 1.125C13.7748 1.125 16.1254 3.4755 16.1254 6.375C16.1254 9.27449 13.7748 11.625 10.8754 11.625C7.97586 11.625 5.62535 9.27449 5.62535 6.375Z" fill="currentColor"></path><path d="M12.4799 13.2375C12.7089 13.2698 12.8022 13.5469 12.6601 13.7293C11.8547 14.7631 11.375 16.063 11.375 17.475C11.375 18.9003 11.8638 20.2114 12.683 21.2499C13.2283 21.9411 13.5009 22.2868 13.4189 22.4559C13.3369 22.625 12.9393 22.625 12.144 22.625H6.46604C4.64774 22.625 3.24195 21.7306 2.0705 20.6146C1.39149 19.9677 1.05302 19.2396 1.13783 18.4638C1.21757 17.7342 1.65623 17.1387 2.1179 16.6868C2.85606 15.9643 3.93357 15.3564 4.64639 14.9543C4.80901 14.8625 4.95275 14.7814 5.06904 14.7122C6.37389 13.9352 7.80596 13.4441 9.27043 13.2375C10.3343 13.0875 11.4161 13.0875 12.4799 13.2375Z" fill="currentColor"></path></svg><span className="block h-1.5 rounded-full bg-neutral-100 w-12 min-w-0"></span><span className="ml-auto h-3 w-4 shrink-0 rounded-[3px] bg-neutral-50"></span></div><div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[5px] border border-border-default/60 bg-white text-neutral-300"><svg xmlns="http://www.w3.org/2000/svg" width="11" height="11" viewBox="0 0 24 24" fill="none" color="currentColor" className=""><path d="M16.7929 16.7929C17.1834 16.4024 17.8166 16.4024 18.2071 16.7929L22.7071 21.2929C23.0976 21.6834 23.0976 22.3166 22.7071 22.7071C22.3166 23.0976 21.6834 23.0976 21.2929 22.7071L16.7929 18.2071C16.4024 17.8166 16.4024 17.1834 16.7929 16.7929Z" fill="currentColor" fillRule="evenodd"></path><path d="M1 11C1 5.47715 5.47715 1 11 1C16.5228 1 21 5.47715 21 11C21 16.5228 16.5228 21 11 21C5.47715 21 1 16.5228 1 11ZM11 3C6.58172 3 3 6.58172 3 11C3 15.4183 6.58172 19 11 19C15.4183 19 19 15.4183 19 11C19 6.58172 15.4183 3 11 3Z" fill="currentColor" fillRule="evenodd"></path></svg></div></div><div className="mt-1.5 flex h-6 min-w-0 items-center gap-1.5 rounded-[5px] border bg-white pl-1 pr-1.5 transition-colors duration-200 text-neutral-300" style={{ borderColor: "rgba(238, 238, 238, 0.6)", boxShadow: "rgba(0, 0, 0, 0.016) 0px 1px 2px" }}><div className="relative flex h-4 w-4 shrink-0 items-center justify-center"><span className="absolute inset-0 flex items-center justify-center" style={{ opacity: "1", filter: "blur(0px)" }}><svg xmlns="http://www.w3.org/2000/svg" width="11" height="11" viewBox="0 0 24 24" fill="none" color="currentColor" className=""><path d="M7.14203 2.25C8.02697 2.25 8.86433 2.64949 9.41958 3.33658L10.8985 5.16667L15.9142 5.16667H15.9142C16.5634 5.16665 17.1089 5.16664 17.5553 5.20301C18.0221 5.24104 18.4657 5.32362 18.8867 5.53755C19.5288 5.86378 20.0509 6.38434 20.3781 7.02462C20.5926 7.44448 20.6754 7.8868 20.7136 8.35222C20.75 8.79737 20.75 9.34133 20.75 9.98869V9.98871V11C20.75 11.5369 20.3135 11.9722 19.775 11.9722C19.2365 11.9722 18.8 11.5369 18.8 11V10.0278C18.8 9.33112 18.7992 8.86709 18.77 8.51056C18.7417 8.16539 18.6917 8.00744 18.6406 7.90737C18.5004 7.63297 18.2766 7.40988 18.0015 7.27006C17.9011 7.21908 17.7427 7.1692 17.3966 7.141C17.039 7.11187 16.5737 7.11111 15.875 7.11111H10.432C10.1371 7.11111 9.85794 6.97795 9.67286 6.74892L7.90122 4.55664C7.71613 4.32761 7.43701 4.19444 7.14203 4.19444H6.6603C5.93904 4.19444 5.45137 4.19501 5.07353 4.2216C4.7056 4.2475 4.51521 4.29457 4.38071 4.35215C3.9214 4.54879 3.55536 4.91379 3.35816 5.37179C3.30066 5.50534 3.25328 5.69649 3.22725 6.06509C3.20056 6.44283 3.2 6.92926 3.2 7.64489V18.7778C3.2 19.3147 2.76348 19.75 2.225 19.75C1.68652 19.75 1.25 19.3147 1.25 18.7778V7.61046V7.61044C1.24999 6.93783 1.24998 6.38264 1.28207 5.92847C1.31534 5.45744 1.38658 5.02214 1.56632 4.60469C1.96071 3.68869 2.6928 2.95869 3.61141 2.56542C4.02949 2.38644 4.46387 2.31523 4.93624 2.28198C5.39091 2.24998 5.94775 2.24999 6.62538 2.25H6.62539H7.14203Z" fill="currentColor"></path><path d="M20.3201 10.3678C21.1491 10.4898 21.8892 10.7614 22.3622 11.457C22.8359 12.1536 22.8144 12.9408 22.6198 13.7542C22.432 14.5395 22.0405 15.5137 21.5612 16.7068L21.5611 16.707C21.2076 17.5871 20.582 19.1443 20.2833 19.702C19.9714 20.2844 19.6166 20.7556 19.0967 21.1061C18.577 21.4564 18.0065 21.6091 17.3484 21.6811C16.7179 21.75 15.9426 21.75 14.9903 21.75L6.82564 21.75H6.82562C5.53437 21.75 4.48102 21.7501 3.67955 21.6322C2.85055 21.5102 2.11046 21.2386 1.63746 20.543C1.16382 19.8464 1.18526 19.0592 1.37984 18.2458C1.56772 17.4605 2.29668 15.6461 2.77606 14.4529C3.12961 13.5728 3.41769 12.8557 3.71637 12.298C4.02829 11.7156 4.38309 11.2444 4.90302 10.8939C5.42272 10.5436 5.99323 10.3909 6.65124 10.3189C7.28177 10.25 8.05707 10.25 9.00939 10.25H9.00944H17.174H17.1741C18.4653 10.25 19.5187 10.2499 20.3201 10.3678Z" fill="currentColor"></path></svg></span></div><div className="relative h-3 min-w-0 flex-1 overflow-hidden"><div className="absolute inset-y-0 left-0 flex items-center" style={{ opacity: "1", filter: "blur(0px)" }}><span className="block h-1.5 rounded-full bg-neutral-100 w-14"></span></div></div></div><div className="mt-2.5 space-y-0.5"><div><div className="flex h-6 items-center gap-2 rounded-md px-2 transition-colors duration-200 "><div className="flex h-4 w-4 shrink-0 items-center justify-center transition-colors duration-200 text-neutral-300"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path fillRule="evenodd" clipRule="evenodd" d="M9.5238 1.99594C10.3597 1.52688 11.1339 1.25 12 1.25C12.8661 1.25 13.6403 1.52688 14.4762 1.99594C15.2861 2.45043 16.2141 3.12145 17.3811 3.96522L18.8902 5.05633C19.8267 5.73347 20.5747 6.2743 21.1389 6.77487C21.7214 7.29173 22.1573 7.807 22.4337 8.45513C22.7107 9.10469 22.7777 9.77045 22.7406 10.5381C22.7047 11.2789 22.5674 12.1726 22.3961 13.2871L22.0808 15.3387C21.8374 16.9225 21.6436 18.1837 21.3589 19.1662C21.0645 20.1821 20.6498 20.9887 19.9086 21.6052C19.1704 22.2192 18.2911 22.4926 17.2169 22.6231C16.172 22.75 14.8538 22.75 13.1889 22.75H10.8111C9.14615 22.75 7.82799 22.75 6.78305 22.6231C5.7089 22.4926 4.82957 22.2192 4.0914 21.6052C3.35015 20.9887 2.93544 20.1821 2.64104 19.1662C2.35634 18.1836 2.16255 16.9225 1.91918 15.3387L1.60392 13.2872C1.43263 12.1727 1.29527 11.2789 1.25941 10.5381C1.22224 9.77045 1.28925 9.10469 1.56629 8.45513C1.84273 7.807 2.27854 7.29173 2.86109 6.77487C3.42528 6.27429 4.17329 5.73346 5.10983 5.05632L6.61887 3.96524C7.78587 3.12145 8.71389 2.45043 9.5238 1.99594ZM9.6143 16.2109C9.17849 15.8717 8.55017 15.95 8.21093 16.3858C7.87169 16.8216 7.94998 17.4499 8.38579 17.7892C9.36407 18.5507 10.6313 19 12 19C13.3687 19 14.636 18.5507 15.6143 17.7892C16.0501 17.4499 16.1284 16.8216 15.7891 16.3858C15.4499 15.95 14.8216 15.8717 14.3858 16.2109C13.765 16.6942 12.9318 17 12 17C11.0683 17 10.2351 16.6942 9.6143 16.2109Z" fill="currentColor"></path></svg></div><div className="relative h-3 w-12 min-w-0"><span className="absolute left-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full transition-[width,background-color] duration-200 w-12 bg-neutral-100" style={{ opacity: "1", filter: "blur(0px)" }}></span></div></div></div><div><div className="flex h-6 items-center gap-2 rounded-md px-2 transition-colors duration-200 "><div className="flex h-4 w-4 shrink-0 items-center justify-center transition-colors duration-200 text-neutral-300"><svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" color="currentColor" className=""><path d="M12.875 17.475C12.875 14.9345 14.9345 12.875 17.475 12.875C20.0155 12.875 22.075 14.9345 22.075 17.475C22.075 18.3798 21.8137 19.2237 21.3626 19.9351L22.5859 21.1717C22.9743 21.5643 22.9709 22.1975 22.5783 22.5859C22.1857 22.9743 21.5525 22.9709 21.1641 22.5783L19.9512 21.3523C19.2364 21.8098 18.3867 22.075 17.475 22.075C14.9345 22.075 12.875 20.0155 12.875 17.475ZM17.475 14.875C16.0391 14.875 14.875 16.0391 14.875 17.475C14.875 18.9109 16.0391 20.075 17.475 20.075C18.9109 20.075 20.075 18.9109 20.075 17.475C20.075 16.0391 18.9109 14.875 17.475 14.875Z" fill="currentColor" fillRule="evenodd"></path><path d="M5.62535 6.375C5.62535 3.4755 7.97586 1.125 10.8754 1.125C13.7748 1.125 16.1254 3.4755 16.1254 6.375C16.1254 9.27449 13.7748 11.625 10.8754 11.625C7.97586 11.625 5.62535 9.27449 5.62535 6.375Z" fill="currentColor"></path><path d="M12.4799 13.2375C12.7089 13.2698 12.8022 13.5469 12.6601 13.7293C11.8547 14.7631 11.375 16.063 11.375 17.475C11.375 18.9003 11.8638 20.2114 12.683 21.2499C13.2283 21.9411 13.5009 22.2868 13.4189 22.4559C13.3369 22.625 12.9393 22.625 12.144 22.625H6.46604C4.64774 22.625 3.24195 21.7306 2.0705 20.6146C1.39149 19.9677 1.05302 19.2396 1.13783 18.4638C1.21757 17.7342 1.65623 17.1387 2.1179 16.6868C2.85606 15.9643 3.93357 15.3564 4.64639 14.9543C4.80901 14.8625 4.95275 14.7814 5.06904 14.7122C6.37389 13.9352 7.80596 13.4441 9.27043 13.2375C10.3343 13.0875 11.4161 13.0875 12.4799 13.2375Z" fill="currentColor"></path></svg></div><div className="relative h-3 w-12 min-w-0"><span className="absolute left-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full transition-[width,background-color] duration-200 w-12 bg-neutral-100" style={{ opacity: "1", filter: "blur(0px)" }}></span></div></div></div><div><div className="flex h-6 items-center gap-2 rounded-md px-2 transition-colors duration-200 "><div className="flex h-4 w-4 shrink-0 items-center justify-center transition-colors duration-200 text-neutral-300"><svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" color="currentColor" className=""><path d="M6.03143 2.25C6.7048 2.24999 7.25551 2.24998 7.70307 2.28655C8.16633 2.3244 8.58473 2.40514 8.97547 2.60423C9.587 2.91582 10.0842 3.413 10.3958 4.02453C10.5949 4.41527 10.6756 4.83367 10.7134 5.29693C10.75 5.74448 10.75 6.29518 10.75 6.96853V6.96856V17.0314V17.0315C10.75 17.7048 10.75 18.2555 10.7134 18.7031C10.6756 19.1663 10.5949 19.5847 10.3958 19.9755C10.0842 20.587 9.587 21.0842 8.97547 21.3958C8.58473 21.5949 8.16633 21.6756 7.70307 21.7134C7.25551 21.75 6.70481 21.75 6.03144 21.75H5.96856C5.29519 21.75 4.74449 21.75 4.29693 21.7134C3.83367 21.6756 3.41527 21.5949 3.02453 21.3958C2.413 21.0842 1.91582 20.587 1.60423 19.9755C1.40514 19.5847 1.3244 19.1663 1.28655 18.7031C1.24998 18.2555 1.24999 17.7048 1.25 17.0314V17.0314V6.96858V6.96857C1.24999 6.2952 1.24998 5.74449 1.28655 5.29693C1.3244 4.83367 1.40514 4.41527 1.60423 4.02453C1.91582 3.413 2.413 2.91582 3.02453 2.60423C3.41527 2.40514 3.83367 2.3244 4.29693 2.28655C4.74449 2.24998 5.2952 2.24999 5.96857 2.25H5.96858H6.03142H6.03143ZM5 17C5 16.4477 5.44772 16 6 16H6.00898C6.56127 16 7.00898 16.4477 7.00898 17C7.00898 17.5523 6.56127 18 6.00898 18H6C5.44772 18 5 17.5523 5 17ZM8.7525 6.25C9.02683 6.25 9.24967 6.47103 9.24992 6.74535L9.25 7.25C9.25 7.52614 9.02614 7.75 8.75 7.75H3.25C2.97386 7.75 2.75 7.52614 2.75 7.25L2.75008 6.74535C2.75033 6.47103 2.97318 6.25 3.2475 6.25H8.7525Z" fill="currentColor" fillRule="evenodd"></path><path d="M15.6456 2.32715C16.0946 2.24499 16.5135 2.21478 16.937 2.30516C17.5983 2.44631 18.1976 2.79397 18.6493 3.29771C18.9383 3.61998 19.1213 3.99851 19.2747 4.42946C19.4229 4.8457 19.5626 5.36916 19.7331 6.00851L19.7332 6.00853L19.7332 6.00856L19.7332 6.00857L22.284 15.5683L22.284 15.5683L22.2841 15.5684C22.4547 16.2078 22.5944 16.7312 22.6733 17.1661C22.755 17.6164 22.7849 18.0357 22.6952 18.4593C22.5551 19.1215 22.2097 19.7226 21.7079 20.1763C21.3867 20.4667 21.0091 20.6508 20.5794 20.8051C20.1646 20.954 19.6432 21.0943 19.0068 21.2655L19.0067 21.2655L19.0066 21.2655L19.0065 21.2656L18.9457 21.2819C18.3093 21.4532 17.7877 21.5935 17.3544 21.6728C16.9054 21.755 16.4864 21.7852 16.063 21.6948C15.4017 21.5537 14.8024 21.206 14.3507 20.7023C14.0617 20.38 13.8787 20.0015 13.7253 19.5705C13.5771 19.1543 13.4374 18.6309 13.2669 17.9916L13.2668 17.9915L13.2668 17.9914L13.2668 17.9914L10.7159 8.43159C10.5453 7.79221 10.4056 7.26874 10.3267 6.83388C10.245 6.38359 10.2151 5.96423 10.3047 5.54067C10.4449 4.87851 10.7903 4.27739 11.2921 3.82372C11.6133 3.53327 11.9908 3.34917 12.4206 3.1949C12.8354 3.04599 13.357 2.90566 13.9935 2.73441L14.0542 2.71808C14.6906 2.54682 15.2122 2.40647 15.6456 2.32715ZM16.8156 16.9528C16.6726 16.4193 16.9892 15.871 17.5227 15.7281L17.5314 15.7257C18.0648 15.5828 18.6132 15.8994 18.7561 16.4328C18.899 16.9663 18.5825 17.5146 18.049 17.6576L18.0403 17.6599C17.5069 17.8028 16.9585 17.4863 16.8156 16.9528ZM18.1391 5.85617C18.1859 6.02786 18.2364 6.21694 18.2923 6.4264C18.3506 6.64479 18.2258 6.87017 18.0098 6.93664L12.8318 8.52996C12.5608 8.61335 12.2748 8.45494 12.2017 8.18098L12.1737 8.07597C12.1372 7.93918 12.103 7.81106 12.0712 7.69067C12.0032 7.43347 12.1515 7.16991 12.4057 7.09167L17.5187 5.51833C17.7847 5.43648 18.0659 5.58767 18.1391 5.85617Z" fill="currentColor" fillRule="evenodd"></path></svg></div><div className="relative h-3 w-12 min-w-0"><span className="absolute left-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full transition-[width,background-color] duration-200 w-12 bg-neutral-100" style={{ opacity: "1", filter: "blur(0px)" }}></span></div></div></div><div><div className="flex h-6 items-center gap-2 rounded-md px-2 transition-colors duration-200 "><div className="flex h-4 w-4 shrink-0 items-center justify-center transition-colors duration-200 text-neutral-300"><svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" color="currentColor" className=""><path d="M21.5973 2.54257C21.1299 2.03918 20.397 1.85063 19.6968 1.78314C18.9611 1.71223 18.08 1.75939 17.1313 1.88382C15.2288 2.13337 12.9302 2.71102 10.7222 3.42176C8.51281 4.13295 6.35914 4.98865 4.74626 5.80847C3.94355 6.21648 3.24734 6.62932 2.74121 7.02586C2.48919 7.22331 2.25922 7.436 2.08623 7.66237C1.92123 7.87829 1.74764 8.18549 1.75002 8.55582C1.75629 9.5279 2.41829 10.2149 3.12327 10.676C3.84284 11.1467 4.77998 11.5014 5.71161 11.7792C6.65324 12.06 7.64346 12.2776 8.49473 12.454C8.55052 12.4655 8.66203 12.4886 8.79867 12.5168C9.31323 12.6231 9.57051 12.6763 9.81237 12.6039C10.0542 12.5315 10.2402 12.3456 10.612 11.9737L14.2929 8.29289C14.6834 7.90237 15.3166 7.90237 15.7071 8.29289C16.0976 8.68342 16.0976 9.31659 15.7071 9.70711L12.2745 13.1397C11.8954 13.5188 11.7059 13.7083 11.6342 13.9543C11.5624 14.2003 11.6203 14.4614 11.736 14.9837C12.1844 17.0084 12.5738 18.6815 12.9623 19.8071C13.1892 20.4645 13.4445 21.0336 13.7678 21.4533C14.1052 21.8913 14.5642 22.2222 15.1683 22.2489C15.5444 22.2655 15.8571 22.0938 16.0715 21.9344C16.2975 21.7666 16.51 21.5414 16.7071 21.2953C17.1031 20.8005 17.5192 20.1159 17.9332 19.3247C18.7652 17.7347 19.6462 15.6028 20.3917 13.4096C21.1368 11.2173 21.7577 8.9306 22.0568 7.0301C22.206 6.0823 22.2798 5.20207 22.2388 4.46477C22.1999 3.76556 22.0509 3.03106 21.5973 2.54257Z" fill="currentColor"></path></svg></div><div className="relative h-3 w-12 min-w-0"><span className="absolute left-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full transition-[width,background-color] duration-200 w-12 bg-neutral-100" style={{ opacity: "1", filter: "blur(0px)" }}></span></div></div></div><div><div className="flex h-6 items-center gap-2 rounded-md px-2 transition-colors duration-200 "><div className="flex h-4 w-4 shrink-0 items-center justify-center transition-colors duration-200 text-neutral-300"><svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" color="currentColor" className=""><path d="M12.8248 1.75C15.0005 1.74998 15.7352 1.74997 17.0953 1.93282C18.4997 2.12164 19.6535 2.52175 20.5659 3.43414C21.4782 4.34653 21.8784 5.50033 22.0672 6.90471C22.2311 8.12428 22.2481 10.047 22.2498 12L22.2434 13.5037C22.2348 15.2454 22.1955 16.6539 21.9904 17.7892C21.7815 18.9461 21.39 19.8839 20.6348 20.6391C19.7766 21.4973 18.6844 21.8843 17.3077 22.0694C15.9643 22.25 14.2436 22.25 12.0529 22.25H11.9385C9.74783 22.25 8.02716 22.25 6.68375 22.0694C5.30709 21.8843 4.21483 21.4973 3.35664 20.6391C2.60147 19.8839 2.20997 18.9461 2.00101 17.7892C1.79594 16.6539 1.75662 15.2454 1.74805 13.5037L1.75019 11.9999C1.75192 10.0469 1.76885 8.12426 1.93281 6.90471C2.12163 5.50033 2.52174 4.34653 3.43413 3.43414C4.34652 2.52175 5.50032 2.12164 6.9047 1.93282C8.26483 1.74996 9.99957 1.74998 12.1755 1.75H12.8248ZM20.085 7.17121C20.2407 8.32894 20.2495 10.2983 20.25 12.4499C20.25 12.6155 20.1157 12.75 19.95 12.75L16.5701 12.75C15.2899 12.75 14.4346 13.7898 14.0241 14.6123C13.7339 15.1938 13.1703 15.75 11.9957 15.75C10.8211 15.75 10.2576 15.1938 9.96734 14.6123C9.55684 13.7898 8.70157 12.75 7.42138 12.75L4.04999 12.75C3.88431 12.75 3.74998 12.6155 3.75002 12.4499C3.75049 10.2983 3.75933 8.32894 3.91498 7.17121C4.07398 5.9886 4.36949 5.3272 4.84834 4.84835C5.32719 4.3695 5.98859 4.07399 7.1712 3.91499C8.38257 3.75212 10.4825 3.75 12.75 3.75C15.0174 3.75 15.6174 3.75212 16.8288 3.91499C18.0114 4.07399 18.6728 4.3695 19.1516 4.84835C19.6305 5.3272 19.926 5.9886 20.085 7.17121Z" fill="currentColor" fillRule="evenodd"></path></svg></div><div className="relative h-3 w-12 min-w-0"><span className="absolute left-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full transition-[width,background-color] duration-200 w-12 bg-neutral-100" style={{ opacity: "1", filter: "blur(0px)" }}></span></div></div></div><div><div className="flex h-6 items-center gap-2 rounded-md px-2 transition-colors duration-200 bg-neutral-50"><div className="flex h-4 w-4 shrink-0 items-center justify-center transition-colors duration-200 text-neutral-300"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" style={{ color: "currentcolor" }}><defs><mask id="agent-sparkle-mask-r68"><rect width="24" height="24" fill="white"></rect><path d="M12.00 7.50 L12.57 7.70 L13.01 8.24 L13.28 8.91 L13.43 9.53 L13.56 9.96 L13.77 10.23 L14.04 10.44 L14.47 10.57 L15.09 10.72 L15.76 10.99 L16.30 11.43 L16.50 12.00 L16.30 12.57 L15.76 13.01 L15.09 13.28 L14.47 13.43 L14.04 13.56 L13.77 13.77 L13.56 14.04 L13.43 14.47 L13.28 15.09 L13.01 15.76 L12.57 16.30 L12.00 16.50 L11.43 16.30 L10.99 15.76 L10.72 15.09 L10.57 14.47 L10.44 14.04 L10.23 13.77 L9.96 13.56 L9.53 13.43 L8.91 13.28 L8.24 13.01 L7.70 12.57 L7.50 12.00 L7.70 11.43 L8.24 10.99 L8.91 10.72 L9.53 10.57 L9.96 10.44 L10.23 10.23 L10.44 9.96 L10.57 9.53 L10.72 8.91 L10.99 8.24 L11.43 7.70Z" fill="black"></path></mask></defs><g mask="url(#agent-sparkle-mask-r68)"><path d="M12.00 5.70 L12.85 5.54 L13.91 4.86 L15.41 3.77 L17.31 2.80 L19.30 2.49 L20.84 3.16 L21.51 4.70 L21.20 6.69 L20.23 8.59 L19.14 10.09 L18.46 11.15 L18.30 12.00 L18.46 12.85 L19.14 13.91 L20.23 15.41 L21.20 17.31 L21.51 19.30 L20.84 20.84 L19.30 21.51 L17.31 21.20 L15.41 20.23 L13.91 19.14 L12.85 18.46 L12.00 18.30 L11.15 18.46 L10.09 19.14 L8.59 20.23 L6.69 21.20 L4.70 21.51 L3.16 20.84 L2.49 19.30 L2.80 17.31 L3.77 15.41 L4.86 13.91 L5.54 12.85 L5.70 12.00 L5.54 11.15 L4.86 10.09 L3.77 8.59 L2.80 6.69 L2.49 4.70 L3.16 3.16 L4.70 2.49 L6.69 2.80 L8.59 3.77 L10.09 4.86 L11.15 5.54Z" fill="currentColor" opacity="0.5"></path><path d="M12.00 0.00 L13.50 0.61 L14.62 2.22 L15.22 4.23 L15.45 6.03 L15.66 7.23 L16.10 7.90 L16.77 8.34 L17.97 8.55 L19.77 8.78 L21.78 9.38 L23.39 10.50 L24.00 12.00 L23.39 13.50 L21.78 14.62 L19.77 15.22 L17.97 15.45 L16.77 15.66 L16.10 16.10 L15.66 16.77 L15.45 17.97 L15.22 19.77 L14.62 21.78 L13.50 23.39 L12.00 24.00 L10.50 23.39 L9.38 21.78 L8.78 19.77 L8.55 17.97 L8.34 16.77 L7.90 16.10 L7.23 15.66 L6.03 15.45 L4.23 15.22 L2.22 14.62 L0.61 13.50 L0.00 12.00 L0.61 10.50 L2.22 9.38 L4.23 8.78 L6.03 8.55 L7.23 8.34 L7.90 7.90 L8.34 7.23 L8.55 6.03 L8.78 4.23 L9.38 2.22 L10.50 0.61Z" fill="currentColor"></path></g></svg></div><div className="relative h-3 w-12 min-w-0"><span className="absolute left-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full transition-[width,background-color] duration-200 w-10 bg-neutral-200/70" style={{ opacity: "1", filter: "blur(0px)" }}></span></div></div><div className="relative ml-[15px] space-y-0.5 border-l-2 border-border-default/60 py-1 pl-3"><div className="flex h-5 min-w-0 items-center gap-2 pr-2"><span className="block h-1.5 rounded-full bg-neutral-100 w-20"></span><span className="ml-auto h-1.5 w-1.5 shrink-0 rounded-full opacity-50 bg-orange-400"></span></div><div className="flex h-5 min-w-0 items-center gap-2 pr-2"><span className="block h-1.5 rounded-full bg-neutral-100 w-20"></span><span className="ml-auto h-1.5 w-1.5 shrink-0 rounded-full opacity-50 bg-blue-400"></span></div><div className="flex h-5 min-w-0 items-center gap-2 pr-2"><span className="block h-1.5 rounded-full bg-neutral-100 w-20"></span><span className="ml-auto h-1.5 w-1.5 shrink-0 rounded-full opacity-50 bg-blue-400"></span></div></div></div></div><div className="mt-2 flex items-center px-2 text-neutral-300"><span className="block h-1.5 rounded-full bg-neutral-100 w-12"></span><svg xmlns="http://www.w3.org/2000/svg" width="9" height="9" viewBox="0 0 24 24" fill="none" color="currentColor" className="ml-1"><path d="M18.593,8.195 C19.038,8.522 19.133,9.148 18.805,9.593 C18.551,9.938 18.296,10.267 18.073,10.553 C17.628,11.124 17.014,11.888 16.348,12.656 C15.686,13.418 14.952,14.206 14.267,14.812 C13.925,15.114 13.572,15.391 13.228,15.599 C12.911,15.79 12.476,16 12,16 C11.524,16 11.088,15.79 10.772,15.599 C10.428,15.391 10.075,15.114 9.733,14.812 C9.048,14.206 8.314,13.418 7.652,12.656 C6.985,11.888 6.372,11.124 5.927,10.553 C5.703,10.267 5.449,9.938 5.195,9.593 C4.867,9.148 4.962,8.522 5.407,8.195 C5.586,8.063 5.794,8 6,8 L12,8 L18,8 C18.206,8 18.414,8.063 18.593,8.195 Z" fill="currentColor"></path></svg><svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="none" color="currentColor" className="ml-auto"><path d="M12.0897 2.25005C12.5237 2.24967 12.8807 2.24936 13.1935 2.33316C14.0346 2.55855 14.6917 3.21557 14.917 4.05673C15.0008 4.36947 15.0005 4.72651 15.0002 5.16048V5.16049L15.0001 7.5001C15.0001 8.05163 15.0017 8.38984 15.0346 8.6346C15.0635 8.84973 15.1047 8.88565 15.1095 8.88991L15.1103 8.89066C15.1145 8.89554 15.1505 8.93668 15.3656 8.9656C15.6104 8.99851 15.9486 9.0001 16.5001 9.0001L18.8397 9.00005C19.2737 8.99967 19.6307 8.99936 19.9435 9.08316C20.7846 9.30855 21.4417 9.96557 21.667 10.8067C21.7508 11.1195 21.7505 11.4765 21.7502 11.9105V12.0897C21.7505 12.5237 21.7508 12.8807 21.667 13.1935C21.4417 14.0346 20.7846 14.6917 19.9435 14.917C19.6307 15.0008 19.2737 15.0005 18.8397 15.0002L16.5001 15.0001C15.9486 15.0001 15.6104 15.0017 15.3656 15.0346C15.1505 15.0635 15.1145 15.1047 15.1103 15.1095L15.1095 15.1103C15.1047 15.1145 15.0635 15.1505 15.0346 15.3656C15.0017 15.6104 15.0001 15.9486 15.0001 16.5001L15.0002 18.8397C15.0005 19.2737 15.0008 19.6307 14.917 19.9435C14.6917 20.7846 14.0346 21.4417 13.1935 21.667C12.8807 21.7508 12.5237 21.7505 12.0897 21.7502H11.9105C11.4765 21.7505 11.1195 21.7508 10.8067 21.667C9.96557 21.4417 9.30855 20.7846 9.08316 19.9435C8.99936 19.6307 8.99967 19.2737 9.00005 18.8397L9.0001 16.5001C9.0001 15.9486 8.99851 15.6104 8.9656 15.3656C8.93668 15.1505 8.89554 15.1145 8.89066 15.1103L8.88991 15.1095C8.88565 15.1047 8.84973 15.0635 8.6346 15.0346C8.38984 15.0017 8.05163 15.0001 7.5001 15.0001L5.16049 15.0002H5.16048C4.72651 15.0005 4.36947 15.0008 4.05673 14.917C3.21557 14.6917 2.55855 14.0346 2.33316 13.1935C2.24936 12.8807 2.24967 12.5237 2.25005 12.0897V11.9105C2.24967 11.4765 2.24936 11.1195 2.33316 10.8067C2.55855 9.96557 3.21557 9.30855 4.05673 9.08316C4.36947 8.99936 4.72652 8.99967 5.16049 9.00005L7.5001 9.0001C8.05163 9.0001 8.38984 8.99851 8.6346 8.9656C8.84973 8.93668 8.88565 8.89554 8.88991 8.89066L8.89066 8.88991C8.89554 8.88565 8.93668 8.84973 8.9656 8.6346C8.99851 8.38984 9.0001 8.05163 9.0001 7.5001L9.00005 5.16049C8.99967 4.72652 8.99936 4.36947 9.08316 4.05673C9.30855 3.21557 9.96557 2.55855 10.8067 2.33316C11.1195 2.24936 11.4765 2.24967 11.9105 2.25005H12.0897Z" fill="currentColor"></path></svg></div><div className="mt-1 space-y-0.5"><div className="flex h-6 min-w-0 items-center gap-2 rounded-md px-2"><span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] opacity-50 bg-violet-100 text-violet-500"><svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="none" color="currentColor" className=""><path d="M10 6.25C9.68617 6.25 9.40552 6.4454 9.29661 6.73972L8.78077 8.13378C8.08054 10.0261 7.79598 10.7489 7.27245 11.2725C6.74893 11.796 6.02612 12.0805 4.13378 12.7808L2.73972 13.2966C2.4454 13.4055 2.25 13.6862 2.25 14C2.25 14.3138 2.4454 14.5945 2.73972 14.7034L4.13378 15.2192C6.02612 15.9195 6.74893 16.204 7.27245 16.7275C7.79598 17.2511 8.08054 17.9739 8.78077 19.8662L9.29661 21.2603C9.40552 21.5546 9.68617 21.75 10 21.75C10.3138 21.75 10.5945 21.5546 10.7034 21.2603L11.2192 19.8662C11.9195 17.9739 12.204 17.2511 12.7275 16.7275C13.2511 16.204 13.9739 15.9195 15.8662 15.2192L17.2603 14.7034C17.5546 14.5945 17.75 14.3138 17.75 14C17.75 13.6862 17.5546 13.4055 17.2603 13.2966L15.8662 12.7808C13.9739 12.0805 13.2511 11.796 12.7275 11.2725C12.204 10.7489 11.9195 10.0261 11.2192 8.13378L10.7034 6.73972C10.5945 6.4454 10.3138 6.25 10 6.25Z" fill="currentColor"></path><path d="M18 2.25C17.6862 2.25 17.4055 2.4454 17.2966 2.73972L17.0755 3.33717C16.7618 4.18495 16.6705 4.38548 16.528 4.528C16.3855 4.67053 16.185 4.76183 15.3372 5.07553L14.7397 5.29661C14.4454 5.40552 14.25 5.68617 14.25 6C14.25 6.31383 14.4454 6.59448 14.7397 6.70339L15.3372 6.92447C16.185 7.23817 16.3855 7.32947 16.528 7.47199C16.6705 7.61452 16.7618 7.81505 17.0755 8.66283L17.2966 9.26028C17.4055 9.5546 17.6862 9.75 18 9.75C18.3138 9.75 18.5945 9.5546 18.7034 9.26028L18.9245 8.66283C19.2382 7.81505 19.3295 7.61452 19.472 7.47199C19.6145 7.32947 19.8151 7.23817 20.6628 6.92447L21.2603 6.70339C21.5546 6.59448 21.75 6.31383 21.75 6C21.75 5.68617 21.5546 5.40552 21.2603 5.29661L20.6628 5.07553C19.8151 4.76183 19.6145 4.67053 19.472 4.528C19.3295 4.38548 19.2382 4.18495 18.9245 3.33717L18.7034 2.73972C18.5945 2.4454 18.3138 2.25 18 2.25Z" fill="currentColor"></path></svg></span><span className="block h-1.5 rounded-full bg-neutral-100 w-20"></span></div><div className="flex h-6 min-w-0 items-center gap-2 rounded-md px-2"><span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] opacity-50 bg-violet-100 text-violet-500"><svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="none" color="currentColor" className=""><path d="M21.5973 2.54257C21.1299 2.03918 20.397 1.85063 19.6968 1.78314C18.9611 1.71223 18.08 1.75939 17.1313 1.88382C15.2288 2.13337 12.9302 2.71102 10.7222 3.42176C8.51281 4.13295 6.35914 4.98865 4.74626 5.80847C3.94355 6.21648 3.24734 6.62932 2.74121 7.02586C2.48919 7.22331 2.25922 7.436 2.08623 7.66237C1.92123 7.87829 1.74764 8.18549 1.75002 8.55582C1.75629 9.5279 2.41829 10.2149 3.12327 10.676C3.84284 11.1467 4.77998 11.5014 5.71161 11.7792C6.65324 12.06 7.64346 12.2776 8.49473 12.454C8.55052 12.4655 8.66203 12.4886 8.79867 12.5168C9.31323 12.6231 9.57051 12.6763 9.81237 12.6039C10.0542 12.5315 10.2402 12.3456 10.612 11.9737L14.2929 8.29289C14.6834 7.90237 15.3166 7.90237 15.7071 8.29289C16.0976 8.68342 16.0976 9.31659 15.7071 9.70711L12.2745 13.1397C11.8954 13.5188 11.7059 13.7083 11.6342 13.9543C11.5624 14.2003 11.6203 14.4614 11.736 14.9837C12.1844 17.0084 12.5738 18.6815 12.9623 19.8071C13.1892 20.4645 13.4445 21.0336 13.7678 21.4533C14.1052 21.8913 14.5642 22.2222 15.1683 22.2489C15.5444 22.2655 15.8571 22.0938 16.0715 21.9344C16.2975 21.7666 16.51 21.5414 16.7071 21.2953C17.1031 20.8005 17.5192 20.1159 17.9332 19.3247C18.7652 17.7347 19.6462 15.6028 20.3917 13.4096C21.1368 11.2173 21.7577 8.9306 22.0568 7.0301C22.206 6.0823 22.2798 5.20207 22.2388 4.46477C22.1999 3.76556 22.0509 3.03106 21.5973 2.54257Z" fill="currentColor"></path></svg></span><span className="block h-1.5 rounded-full bg-neutral-100 w-20"></span></div><div className="flex h-6 min-w-0 items-center gap-2 rounded-md px-2"><span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] opacity-50 bg-blue-100 text-blue-500"><svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="none" color="currentColor" className=""><path d="M12.875 17.475C12.875 14.9345 14.9345 12.875 17.475 12.875C20.0155 12.875 22.075 14.9345 22.075 17.475C22.075 18.3798 21.8137 19.2237 21.3626 19.9351L22.5859 21.1717C22.9743 21.5643 22.9709 22.1975 22.5783 22.5859C22.1857 22.9743 21.5525 22.9709 21.1641 22.5783L19.9512 21.3523C19.2364 21.8098 18.3867 22.075 17.475 22.075C14.9345 22.075 12.875 20.0155 12.875 17.475ZM17.475 14.875C16.0391 14.875 14.875 16.0391 14.875 17.475C14.875 18.9109 16.0391 20.075 17.475 20.075C18.9109 20.075 20.075 18.9109 20.075 17.475C20.075 16.0391 18.9109 14.875 17.475 14.875Z" fill="currentColor" fillRule="evenodd"></path><path d="M5.62535 6.375C5.62535 3.4755 7.97586 1.125 10.8754 1.125C13.7748 1.125 16.1254 3.4755 16.1254 6.375C16.1254 9.27449 13.7748 11.625 10.8754 11.625C7.97586 11.625 5.62535 9.27449 5.62535 6.375Z" fill="currentColor"></path><path d="M12.4799 13.2375C12.7089 13.2698 12.8022 13.5469 12.6601 13.7293C11.8547 14.7631 11.375 16.063 11.375 17.475C11.375 18.9003 11.8638 20.2114 12.683 21.2499C13.2283 21.9411 13.5009 22.2868 13.4189 22.4559C13.3369 22.625 12.9393 22.625 12.144 22.625H6.46604C4.64774 22.625 3.24195 21.7306 2.0705 20.6146C1.39149 19.9677 1.05302 19.2396 1.13783 18.4638C1.21757 17.7342 1.65623 17.1387 2.1179 16.6868C2.85606 15.9643 3.93357 15.3564 4.64639 14.9543C4.80901 14.8625 4.95275 14.7814 5.06904 14.7122C6.37389 13.9352 7.80596 13.4441 9.27043 13.2375C10.3343 13.0875 11.4161 13.0875 12.4799 13.2375Z" fill="currentColor"></path></svg></span><span className="block h-1.5 rounded-full bg-neutral-100 w-20"></span></div><div className="flex h-6 min-w-0 items-center gap-2 rounded-md px-2"><span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] opacity-50 bg-green-100 text-green-600"><svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="none" color="currentColor" className=""><path d="M4.25 7C4.25 4.37665 6.37665 2.25 9 2.25C11.6234 2.25 13.75 4.37665 13.75 7C13.75 9.62335 11.6234 11.75 9 11.75C6.37665 11.75 4.25 9.62335 4.25 7Z" fill="currentColor"></path><path d="M1.25 19C1.25 15.8244 3.82436 13.25 7 13.25H11C14.1756 13.25 16.75 15.8244 16.75 19C16.75 20.5188 15.5188 21.75 14 21.75H4C2.48122 21.75 1.25 20.5188 1.25 19Z" fill="currentColor"></path><path d="M13.373 11.4644C13.8803 11.6492 14.4279 11.75 14.9991 11.75C17.6224 11.75 19.7491 9.62335 19.7491 7C19.7491 4.37665 17.6224 2.25 14.9991 2.25C14.4279 2.25 13.8803 2.35081 13.373 2.5356C14.5307 3.67 15.2491 5.25111 15.2491 7C15.2491 8.74889 14.5307 10.33 13.373 11.4644Z" fill="currentColor"></path><path d="M17.24 21.75H19.9995C21.5183 21.75 22.7495 20.5188 22.7495 19C22.7495 15.8244 20.1752 13.25 16.9995 13.25H15.416C17.1391 14.5754 18.2495 16.658 18.2495 19C18.2495 20.0488 17.8697 21.0088 17.24 21.75Z" fill="currentColor"></path></svg></span><span className="block h-1.5 rounded-full bg-neutral-100 w-20"></span></div></div><div className="mt-auto space-y-1 pb-1"><div className="flex h-7 items-center gap-2 rounded-md px-2 text-neutral-300"><svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" color="currentColor" className=""><path d="M4.25 7C4.25 4.37665 6.37665 2.25 9 2.25C11.6234 2.25 13.75 4.37665 13.75 7C13.75 9.62335 11.6234 11.75 9 11.75C6.37665 11.75 4.25 9.62335 4.25 7Z" fill="currentColor"></path><path d="M1.25 19C1.25 15.8244 3.82436 13.25 7 13.25H11C14.1756 13.25 16.75 15.8244 16.75 19C16.75 20.5188 15.5188 21.75 14 21.75H4C2.48122 21.75 1.25 20.5188 1.25 19Z" fill="currentColor"></path><path d="M13.373 11.4644C13.8803 11.6492 14.4279 11.75 14.9991 11.75C17.6224 11.75 19.7491 9.62335 19.7491 7C19.7491 4.37665 17.6224 2.25 14.9991 2.25C14.4279 2.25 13.8803 2.35081 13.373 2.5356C14.5307 3.67 15.2491 5.25111 15.2491 7C15.2491 8.74889 14.5307 10.33 13.373 11.4644Z" fill="currentColor"></path><path d="M17.24 21.75H19.9995C21.5183 21.75 22.7495 20.5188 22.7495 19C22.7495 15.8244 20.1752 13.25 16.9995 13.25H15.416C17.1391 14.5754 18.2495 16.658 18.2495 19C18.2495 20.0488 17.8697 21.0088 17.24 21.75Z" fill="currentColor"></path></svg><span className="block h-1.5 rounded-full bg-neutral-100 w-12"></span></div><div className="flex h-7 items-center gap-2 rounded-md px-2 text-neutral-300"><svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" color="currentColor" className=""><path d="M9.74975 22.4469C10.0241 22.6444 10.3181 22.7181 10.5977 22.75H13.4023C13.6819 22.7181 13.9759 22.6444 14.2503 22.4469C14.5245 22.2495 14.6873 21.9946 14.8058 21.7402C14.9122 21.5117 15.4485 19.9112 15.4485 19.9112C15.4485 19.9112 15.7104 19.4678 15.9256 19.3266C16.3481 19.0495 16.7744 18.9894 17.0521 19.0495C17.0521 19.0495 18.9336 19.5792 19.1993 19.6213C19.4948 19.6681 19.8181 19.674 20.1524 19.5385C20.4866 19.4031 20.714 19.1739 20.893 18.935L22.3316 16.4526C22.4442 16.1934 22.5272 15.9008 22.4917 15.5633C22.4561 15.2258 22.3138 14.9568 22.1496 14.7266C22.0021 14.5199 20.7592 13.1363 20.5441 12.898C20.5441 12.898 20.2841 12.4993 20.2841 11.9998C20.2841 11.4151 20.5441 11.1019 20.5441 11.1019C20.5441 11.1019 22.0021 9.47998 22.1496 9.2733C22.3138 9.04311 22.4561 8.7741 22.4917 8.4366C22.5272 8.09914 22.4442 7.80652 22.3316 7.54733C22.2304 7.31456 20.893 5.06487 20.893 5.06487C20.714 4.82595 20.4866 4.59685 20.1524 4.46138C19.8181 4.32586 19.4948 4.33183 19.1993 4.3786C18.9336 4.42064 17.382 4.85698 17.0521 4.95035C17.0521 4.95035 16.5227 5.06487 15.9256 4.67329C15.7104 4.53218 15.5437 4.32813 15.4484 4.08872C15.4484 4.08872 14.9122 2.48829 14.8058 2.25981C14.6873 2.00543 14.5245 1.75047 14.2503 1.55308C13.9759 1.3556 13.6819 1.28188 13.4023 1.25H10.5977C10.3181 1.28188 10.0241 1.3556 9.74975 1.55308C9.47551 1.75047 9.31274 2.00543 9.19424 2.25981C9.0878 2.48829 8.55157 4.08872 8.55157 4.08872C8.45627 4.32813 8.28956 4.53218 8.07438 4.67329C7.47727 5.06487 6.94794 4.95035 6.94794 4.95035C6.61796 4.85698 5.06641 4.42064 4.80069 4.3786C4.50518 4.33183 4.18189 4.32586 3.84759 4.46138C3.51342 4.59685 3.28602 4.82595 3.10699 5.06487C3.10699 5.06487 1.76957 7.31456 1.66843 7.54733C1.55583 7.80652 1.47276 8.09914 1.50833 8.4366C1.5439 8.7741 1.68619 9.04311 1.85043 9.2733C1.99791 9.47998 3.45586 11.1019 3.45586 11.1019C3.45586 11.1019 3.71591 11.4151 3.71591 11.9998C3.71591 12.4993 3.45588 12.898 3.45588 12.898C3.24083 13.1363 1.99791 14.5199 1.85044 14.7266C1.68619 14.9568 1.5439 15.2258 1.50833 15.5633C1.47276 15.9008 1.55583 16.1934 1.66844 16.4526L3.10697 18.935C3.28601 19.1739 3.51341 19.4031 3.84761 19.5385C4.18191 19.674 4.50519 19.6681 4.80071 19.6213C5.06643 19.5792 6.94789 19.0495 6.94789 19.0495C7.22563 18.9894 7.65193 19.0495 8.07443 19.3266C8.28957 19.4678 8.55153 19.9112 8.55153 19.9112C8.55153 19.9112 9.0878 21.5117 9.19424 21.7402C9.31274 21.9946 9.47551 22.2495 9.74975 22.4469ZM12.0195 15.5C13.9525 15.5 15.5195 13.933 15.5195 12C15.5195 10.067 13.9525 8.5 12.0195 8.5C10.0865 8.5 8.51953 10.067 8.51953 12C8.51953 13.933 10.0865 15.5 12.0195 15.5Z" fill="currentColor" fillRule="evenodd"></path></svg><span className="block h-1.5 rounded-full bg-neutral-100 w-16"></span></div></div></aside><main className="flex min-w-0 flex-1 flex-col bg-white"><div className="flex shrink-0 items-center justify-between border-b border-border-default/60 px-4" style={{ height: "39px" }}><span className="block h-1.5 rounded-full bg-neutral-100 w-12 bg-neutral-200/60"></span><div className="flex items-center gap-1.5"><div className="relative flex h-6 w-6 items-center justify-center rounded-md border border-border-default/60 bg-white text-neutral-300"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M3.92786 9.27697C3.9279 4.84152 7.54418 1.25 12 1.25C16.4558 1.25 20.0721 4.84155 20.0721 9.27703C20.0722 10.3087 20.1416 11.0873 20.6173 11.7872C20.7984 12.0497 21.1413 12.4936 21.3696 12.8505C21.6255 13.2503 21.8754 13.7324 21.9613 14.2941C22.2416 16.1269 20.9494 17.3136 19.6625 17.8453C15.1298 19.7182 8.87017 19.7182 4.33747 17.8453C3.05055 17.3136 1.75837 16.1269 2.03868 14.2941C2.1246 13.7324 2.37453 13.2503 2.63034 12.8505C2.85874 12.4935 3.20169 12.0496 3.38272 11.7872C3.85839 11.0873 3.92777 10.3086 3.92786 9.27697Z" fill="currentColor"></path><path d="M14.7776 21.951C13.9742 22.4563 13.0187 22.7477 11.9984 22.7477C10.9782 22.7477 10.0227 22.4563 9.21934 21.951C8.50629 21.5026 8.14977 21.2784 8.27453 20.9057C8.3993 20.533 8.89126 20.5747 9.87518 20.6582C11.2823 20.7775 12.7145 20.7775 14.1217 20.6582C15.1056 20.5747 15.5976 20.533 15.7224 20.9057C15.8471 21.2784 15.4906 21.5026 14.7776 21.951Z" fill="currentColor"></path></svg></div><div className="flex h-6 items-center gap-1.5 rounded-md border border-border-default/60 bg-white px-1.5 text-neutral-300"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 1.75C13.4892 1.75 14.9255 1.78112 16.2754 1.83887L16.3418 1.8418C17.509 1.89169 18.4719 1.93277 19.2588 2.0918C20.0995 2.26171 20.7921 2.57464 21.4023 3.18945C22.6167 4.41312 22.6298 5.95045 22.71 8.22363C22.7359 8.95905 22.75 9.72053 22.75 10.5C22.75 11.2795 22.7359 12.0409 22.71 12.7764C22.6298 15.0495 22.6167 16.5869 21.4023 17.8105C20.7921 18.4254 20.0995 18.7383 19.2588 18.9082C18.4718 19.0672 17.5091 19.1083 16.3418 19.1582L16.2754 19.1611C15.5355 19.1928 14.7696 19.2165 13.9834 19.2314C13.1863 19.2466 12.9733 19.2607 12.7988 19.3271C12.6239 19.3938 12.4615 19.5198 11.873 20.0244L9.69336 21.8936C9.4251 22.1236 9.08286 22.25 8.72949 22.25C7.91249 22.2498 7.25022 21.5875 7.25 20.7705V19.1396C6.26419 19.0959 5.43456 19.0483 4.74121 18.9082C3.90049 18.7383 3.20788 18.4254 2.59766 17.8105C1.38331 16.5869 1.37023 15.0495 1.29004 12.7764C1.26409 12.0409 1.25 11.2795 1.25 10.5C1.25 9.72053 1.26409 8.95905 1.29004 8.22363C1.37023 5.95046 1.38331 4.41312 2.59766 3.18945C3.20788 2.57464 3.90049 2.26171 4.74121 2.0918C5.52815 1.93277 6.49097 1.89169 7.6582 1.8418L7.72461 1.83887C9.0745 1.78112 10.5108 1.75 12 1.75ZM12.7695 6.37891C12.6089 5.59322 11.5465 5.5437 11.2734 6.23145L11.2305 6.37891C10.9069 7.96093 9.7271 9.21903 8.19043 9.6543L7.87891 9.73047C7.04105 9.90178 7.04098 11.0983 7.87891 11.2695C9.56635 11.6146 10.8854 12.9337 11.2305 14.6211C11.4018 15.4588 12.5981 15.4588 12.7695 14.6211C13.1146 12.9337 14.4337 11.6146 16.1211 11.2695C16.959 11.0983 16.959 9.90174 16.1211 9.73047C14.4337 9.38543 13.1146 8.06627 12.7695 6.37891Z" fill="currentColor"></path></svg><span className="block h-1.5 rounded-full bg-neutral-100 w-5 bg-neutral-200/60"></span></div><div className="flex h-6 items-center gap-1.5 rounded-md border border-border-default/60 bg-white px-1.5"><svg width="11" height="11" viewBox="0 0 110 110" fill="none" xmlns="http://www.w3.org/2000/svg" className="no-invert"><rect width="110" height="110" rx="55" fill="#FCEFA5"></rect><g filter="url(#credit-inner-r6d)"><rect x="10" y="10" width="90" height="90" rx="45" fill="#F3CF4A"></rect></g><path d="M57.793 45.6628L57.7645 57.229C57.762 58.2755 58.643 59.0976 59.666 59.0034L70.3473 58.0192C73.6085 57.7187 76.0671 54.8683 75.9404 51.5348C75.8282 48.5817 73.7063 46.1097 70.8485 45.6027L60.0954 43.6952C58.8953 43.4823 57.796 44.4216 57.793 45.6628Z" fill="#F5E7AA"></path><path d="M75.9757 53.1497L75.9338 52.0482C75.3064 48.9455 69.8975 45.447 46.1865 44.2881C44.6373 44.2124 43.3916 42.9476 43.3309 41.3686C43.1744 37.2953 43.0423 33.8984 42.9355 31.1018C42.8701 29.3903 44.2187 27.9625 45.8996 28.0008C64.3322 28.42 74.8865 32.9433 75.3424 36.5251L75.9338 52.0482C76.0095 52.4227 76.0156 52.7915 75.9757 53.1497Z" fill="#FDF5D1"></path><path d="M52.207 63.3372L52.2355 51.771C52.238 50.7246 51.357 49.9024 50.334 49.9966L39.6527 50.9808C36.3915 51.2813 33.9329 54.1317 34.0596 57.4652C34.1718 60.4183 36.2937 62.8903 39.1515 63.3973L49.9046 65.3048C51.1047 65.5177 52.204 64.5784 52.207 63.3372Z" fill="#F5E7AA"></path><path d="M34.0243 55.8503L34.0662 56.9518C34.6936 60.0545 40.1025 63.553 63.8135 64.7119C65.3627 64.7876 66.6084 66.0524 66.6691 67.6314C66.8256 71.7047 66.9577 75.1016 67.0645 77.8982C67.1299 79.6097 65.7813 81.0375 64.1004 80.9992C45.6678 80.58 35.1135 76.0567 34.6576 72.4749L34.0662 56.9518C33.9905 56.5773 33.9844 56.2085 34.0243 55.8503Z" fill="#FDF5D1"></path><defs><filter id="credit-inner-r6d" x="10" y="10" width="90" height="90" filterUnits="userSpaceOnUse" colorInterpolationFilters="sRGB"><feFlood floodOpacity="0" result="BackgroundImageFix"></feFlood><feBlend mode="normal" in="SourceGraphic" in2="BackgroundImageFix" result="shape"></feBlend><feColorMatrix in="SourceAlpha" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 127 0" result="hardAlpha"></feColorMatrix><feOffset dy="6"></feOffset><feComposite in2="hardAlpha" operator="arithmetic" k2="-1" k3="1"></feComposite><feColorMatrix type="matrix" values="0 0 0 0 0.945098 0 0 0 0 0.752941 0 0 0 0 0.27451 0 0 0 1 0"></feColorMatrix><feBlend mode="normal" in2="shape" result="effect1_innerShadow"></feBlend></filter></defs></svg><span className="block h-1.5 rounded-full bg-neutral-100 w-7 bg-neutral-200/60"></span></div><div className="relative h-6 shrink-0" style={{ width: "24px" }}><span className="absolute left-0 top-0 z-30 flex h-6 w-6 items-center justify-center overflow-hidden rounded-full bg-indigo-100 text-[9px] font-medium text-indigo-400 outline outline-[1.5px] outline-white" title="Elisabeth Bangoura"><span className="absolute inset-0 bg-neutral-100"></span><img src="https://img.clerk.com/eyJ0eXBlIjoicHJveHkiLCJzcmMiOiJodHRwczovL2ltYWdlcy5jbGVyay5kZXYvb2F1dGhfZ29vZ2xlL2ltZ18zR3JGV3RHcnNHbUJkc3FQV0NPY2pzVGIwbXAifQ" alt="" loading="eager" className="absolute inset-0 h-full w-full object-cover transition-opacity duration-150" style={{ opacity: "0" }} /></span></div></div></div><div className="flex h-8 shrink-0 items-center justify-between border-b border-border-default/60 px-4"><div className="flex h-6 items-center gap-1.5 rounded-md border border-border-default/60 bg-white pl-1.5 pr-2 text-neutral-300"><svg xmlns="http://www.w3.org/2000/svg" width="11" height="11" viewBox="0 0 24 24" fill="none" color="currentColor" className=""><path d="M12 1.25C6.06294 1.25 1.25 6.06294 1.25 12C1.25 17.9371 6.06294 22.75 12 22.75C17.9371 22.75 22.75 17.9371 22.75 12C22.75 6.06294 17.9371 1.25 12 1.25ZM13 8C13 7.44772 12.5523 7 12 7C11.4477 7 11 7.44772 11 8V12C11 12.2652 11.1054 12.5196 11.2929 12.7071L13.2929 14.7071C13.6834 15.0976 14.3166 15.0976 14.7071 14.7071C15.0976 14.3166 15.0976 13.6834 14.7071 13.2929L13 11.5858V8Z" fill="currentColor" fillRule="evenodd"></path></svg><span className="block h-1.5 rounded-full bg-neutral-100 w-8 bg-neutral-200/60"></span></div><div className="flex h-6 items-center gap-1.5 rounded-md border border-border-default/60 bg-white px-2 text-neutral-300"><svg xmlns="http://www.w3.org/2000/svg" width="11" height="11" viewBox="0 0 24 24" fill="none" color="currentColor" className=""><path d="M14 4C14 4.55228 13.5523 5 13 5L3 5C2.44771 5 2 4.55228 2 4C2 3.44772 2.44771 3 3 3L13 3C13.5523 3 14 3.44772 14 4Z" fill="currentColor" fillRule="evenodd"></path><path d="M12 19C12 19.5523 11.5523 20 11 20L3 20C2.44771 20 2 19.5523 2 19C2 18.4477 2.44771 18 3 18L11 18C11.5523 18 12 18.4477 12 19Z" fill="currentColor" fillRule="evenodd"></path><path d="M22 19C22 19.5523 21.5523 20 21 20L17 20C16.4477 20 16 19.5523 16 19C16 18.4477 16.4477 18 17 18L21 18C21.5523 18 22 18.4477 22 19Z" fill="currentColor" fillRule="evenodd"></path><path d="M22 11.5C22 12.0523 21.5523 12.5 21 12.5L11 12.5C10.4477 12.5 10 12.0523 10 11.5C10 10.9477 10.4477 10.5 11 10.5L21 10.5C21.5523 10.5 22 10.9477 22 11.5Z" fill="currentColor" fillRule="evenodd"></path><path d="M22 4C22 4.55228 21.5523 5 21 5L19 5C18.4477 5 18 4.55228 18 4C18 3.44772 18.4477 3 19 3L21 3C21.5523 3 22 3.44772 22 4Z" fill="currentColor" fillRule="evenodd"></path><path d="M6 11.5C6 12.0523 5.55228 12.5 5 12.5L3 12.5C2.44772 12.5 2 12.0523 2 11.5C2 10.9477 2.44772 10.5 3 10.5L5 10.5C5.55228 10.5 6 10.9477 6 11.5Z" fill="currentColor" fillRule="evenodd"></path><path d="M16.75 3.47825C16.75 3.48548 16.75 3.49273 16.75 3.5L16.75 4.52176C16.75 4.73604 16.75 4.93288 16.7387 5.09821C16.7266 5.27585 16.699 5.47119 16.6168 5.6697C16.4392 6.0985 16.0985 6.43918 15.6697 6.61679C15.4712 6.69901 15.2759 6.72663 15.0982 6.73875C14.9329 6.75003 14.736 6.75002 14.5218 6.75L14.4782 6.75C14.264 6.75002 14.0671 6.75003 13.9018 6.73875C13.7241 6.72663 13.5288 6.69901 13.3303 6.61679C12.9015 6.43918 12.5608 6.0985 12.3832 5.6697C12.301 5.47119 12.2734 5.27585 12.2613 5.09821C12.25 4.93289 12.25 4.73604 12.25 4.52176L12.25 3.47824C12.25 3.26396 12.25 3.06712 12.2613 2.90179C12.2734 2.72415 12.301 2.52881 12.3832 2.33031C12.5608 1.90151 12.9015 1.56083 13.3303 1.38321C13.5288 1.30099 13.7241 1.27338 13.9018 1.26126C14.0671 1.24998 14.264 1.24999 14.4782 1.25C14.4855 1.25 14.4927 1.25 14.5 1.25C14.5073 1.25 14.5145 1.25 14.5218 1.25C14.736 1.24999 14.9329 1.24998 15.0982 1.26126C15.2759 1.27338 15.4712 1.30099 15.6697 1.38321C16.0985 1.56083 16.4392 1.90151 16.6168 2.33031C16.699 2.52881 16.7266 2.72415 16.7387 2.90179C16.75 3.06712 16.75 3.26397 16.75 3.47825Z" fill="currentColor" fillRule="evenodd"></path><path d="M14.75 18.4782C14.75 18.4855 14.75 18.4927 14.75 18.5L14.75 19.5218C14.75 19.736 14.75 19.9329 14.7387 20.0982C14.7266 20.2759 14.699 20.4712 14.6168 20.6697C14.4392 21.0985 14.0985 21.4392 13.6697 21.6168C13.4712 21.699 13.2759 21.7266 13.0982 21.7387C12.9329 21.75 12.736 21.75 12.5218 21.75L12.4782 21.75C12.264 21.75 12.0671 21.75 11.9018 21.7387C11.7241 21.7266 11.5288 21.699 11.3303 21.6168C10.9015 21.4392 10.5608 21.0985 10.3832 20.6697C10.301 20.4712 10.2734 20.2759 10.2613 20.0982C10.25 19.9329 10.25 19.736 10.25 19.5218L10.25 18.4782C10.25 18.264 10.25 18.0671 10.2613 17.9018C10.2734 17.7241 10.301 17.5288 10.3832 17.3303C10.5608 16.9015 10.9015 16.5608 11.3303 16.3832C11.5288 16.301 11.7241 16.2734 11.9018 16.2613C12.0671 16.25 12.264 16.25 12.4782 16.25C12.4855 16.25 12.4927 16.25 12.5 16.25C12.5073 16.25 12.5145 16.25 12.5218 16.25C12.736 16.25 12.9329 16.25 13.0982 16.2613C13.2759 16.2734 13.4712 16.301 13.6697 16.3832C14.0985 16.5608 14.4392 16.9015 14.6168 17.3303C14.699 17.5288 14.7266 17.7241 14.7387 17.9018C14.75 18.0671 14.75 18.264 14.75 18.4782Z" fill="currentColor" fillRule="evenodd"></path><path d="M11.75 10.9782C11.75 10.9855 11.75 10.9927 11.75 11L11.75 12.0218C11.75 12.236 11.75 12.4329 11.7387 12.5982C11.7266 12.7759 11.699 12.9712 11.6168 13.1697C11.4392 13.5985 11.0985 13.9392 10.6697 14.1168C10.4712 14.199 10.2759 14.2266 10.0982 14.2387C9.93288 14.25 9.73603 14.25 9.52176 14.25L9.47824 14.25C9.26396 14.25 9.06711 14.25 8.90179 14.2387C8.72415 14.2266 8.52881 14.199 8.3303 14.1168C7.9015 13.9392 7.56082 13.5985 7.38321 13.1697C7.30099 12.9712 7.27337 12.7759 7.26125 12.5982C7.24997 12.4329 7.24998 12.236 7.25 12.0218L7.25 10.9782C7.24998 10.764 7.24997 10.5671 7.26125 10.4018C7.27337 10.2241 7.30099 10.0288 7.38321 9.83031C7.56082 9.40151 7.9015 9.06083 8.3303 8.88321C8.52881 8.80099 8.72415 8.77338 8.90179 8.76126C9.06712 8.74998 9.26396 8.74999 9.47824 8.75C9.48547 8.75 9.49273 8.75 9.5 8.75C9.50727 8.75 9.51452 8.75 9.52175 8.75C9.73603 8.74999 9.93288 8.74998 10.0982 8.76126C10.2759 8.77338 10.4712 8.80099 10.6697 8.88321C11.0985 9.06083 11.4392 9.40151 11.6168 9.83031C11.699 10.0288 11.7266 10.2241 11.7387 10.4018C11.75 10.5671 11.75 10.764 11.75 10.9782Z" fill="currentColor" fillRule="evenodd"></path></svg><span className="block h-1.5 rounded-full bg-neutral-100 w-12 bg-neutral-200/60"></span></div></div><div className="relative min-h-0 flex-1 overflow-hidden"><div className="absolute inset-0" style={{ opacity: "1", filter: "blur(0px)" }}><div className="flex h-full flex-col items-center justify-center px-10 pb-8"><div className="flex items-center gap-2 overflow-hidden" style={{ height: "16px", marginBottom: "16px", opacity: "1", transform: "none" }}><svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" color="currentColor" className="text-[#7A74FF] opacity-35"><path d="M15 1.25C15.3507 1.25 15.6546 1.49305 15.7317 1.83518L16.2704 4.22676C16.6637 5.97278 18.0272 7.33629 19.7732 7.7296L22.1648 8.26833C22.507 8.3454 22.75 8.64929 22.75 9C22.75 9.35071 22.507 9.6546 22.1648 9.73167L19.7732 10.2704C18.0272 10.6637 16.6637 12.0272 16.2704 13.7732L15.7317 16.1648C15.6546 16.507 15.3507 16.75 15 16.75C14.6493 16.75 14.3454 16.507 14.2683 16.1648L13.7296 13.7732C13.3363 12.0272 11.9728 10.6637 10.2268 10.2704L7.83518 9.73167C7.49305 9.6546 7.25 9.35071 7.25 9C7.25 8.64929 7.49305 8.3454 7.83518 8.26833L10.2268 7.7296C11.9728 7.33629 13.3363 5.97278 13.7296 4.22676L14.2683 1.83518C14.3454 1.49305 14.6493 1.25 15 1.25Z" fill="currentColor"></path><path d="M7 11.25C7.35071 11.25 7.6546 11.493 7.73167 11.8352L8.11647 13.5435C8.37923 14.7099 9.29012 15.6208 10.4565 15.8835L12.1648 16.2683C12.507 16.3454 12.75 16.6493 12.75 17C12.75 17.3507 12.507 17.6546 12.1648 17.7317L10.4565 18.1165C9.29012 18.3792 8.37923 19.2901 8.11647 20.4565L7.73167 22.1648C7.6546 22.507 7.35071 22.75 7 22.75C6.64929 22.75 6.3454 22.507 6.26833 22.1648L5.88353 20.4565C5.62077 19.2901 4.70988 18.3792 3.54345 18.1165L1.83518 17.7317C1.49305 17.6546 1.25 17.3507 1.25 17C1.25 16.6493 1.49305 16.3454 1.83518 16.2683L3.54345 15.8835C4.70988 15.6208 5.62077 14.7099 5.88353 13.5435L6.26833 11.8352C6.3454 11.493 6.64929 11.25 7 11.25Z" fill="currentColor"></path></svg><span className="block h-1.5 rounded-full bg-neutral-100 h-2 w-36 bg-neutral-100"></span></div><div className="relative shrink-0" style={{ width: "390px", height: "88px", transform: "none" }}><div className="absolute inset-0 flex flex-col" style={{ opacity: "1", filter: "blur(0px)", transform: "none" }}><div className="relative w-full shrink-0 overflow-hidden rounded-lg border border-neutral-300 bg-white shadow-[0_0_0_3px_rgba(163,163,163,0.08),0_6px_18px_rgba(0,0,0,0.025)]" style={{ height: "88px" }}><div className="absolute inset-0 p-3" style={{ opacity: "1", filter: "blur(0px)" }}><div className="relative h-8 overflow-hidden"><div className="absolute inset-x-0 top-0" style={{ opacity: "1" }}><span className="block h-1.5 rounded-full bg-neutral-100 h-2 w-44"></span></div></div><div className="mt-3 flex items-center justify-between"><div className="flex gap-1.5"><div className="flex h-5 items-center gap-1.5 rounded-md border border-border-default/60 bg-white px-2 text-neutral-300"><svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="none" color="currentColor" className=""><path d="M19.1141 2.8569C19.4092 2.67983 19.787 2.72634 20.0303 2.96969L21.0303 3.96969C21.2737 4.21304 21.3202 4.59078 21.1431 4.88589L19.6431 7.38589C19.5243 7.58393 19.3209 7.71618 19.0916 7.7444C18.8624 7.77262 18.633 7.69365 18.4697 7.53035L16.4697 5.53035C16.3064 5.36704 16.2274 5.1376 16.2556 4.90838C16.2838 4.67916 16.4161 4.47572 16.6141 4.3569L19.1141 2.8569Z" fill="currentColor"></path><path d="M5.89339 2.29325C7.17125 2.10983 8.52011 2.5097 9.50516 3.49475C10.6071 4.59673 10.9766 6.15231 10.6167 7.55797L16.4419 13.3832C17.8476 13.0233 19.4032 13.3928 20.5052 14.4948C21.4902 15.4798 21.8901 16.8287 21.7067 18.1065C21.6663 18.3876 21.4706 18.6218 21.2012 18.7115C20.9318 18.8013 20.6347 18.7311 20.4339 18.5303L19.0318 17.1282H17.25V19.1536L18.5303 20.4339C18.7311 20.6347 18.8013 20.9318 18.7115 21.2012C18.6218 21.4706 18.3876 21.6663 18.1065 21.7067C16.8287 21.8901 15.4798 21.4902 14.4948 20.5052C13.3936 19.404 13.0239 17.8499 13.3824 16.445L7.55486 10.6175C6.15002 10.976 4.59591 10.6063 3.49475 9.50516C2.5097 8.52011 2.10983 7.17125 2.29325 5.89339C2.3336 5.61229 2.52927 5.37808 2.79871 5.28836C3.06816 5.19865 3.36516 5.26882 3.56597 5.46963L4.8463 6.74996H6.87175V4.9681L5.46963 3.56597C5.26882 3.36516 5.19865 3.06816 5.28836 2.79871C5.37808 2.52927 5.61229 2.3336 5.89339 2.29325Z" fill="currentColor"></path><path d="M7.7032 12.5332L3.36553 16.8709C2.54482 17.6916 2.54482 19.0222 3.36553 19.8429L4.15725 20.6346C4.97796 21.4553 6.30859 21.4553 7.1293 20.6346L11.467 16.297L7.7032 12.5332Z" fill="currentColor"></path><path d="M13.8809 9.05572L14.9415 10.1164L18.5285 6.52941L17.4678 5.46875L13.8809 9.05572Z" fill="currentColor"></path></svg><span className="block h-1.5 rounded-full bg-neutral-100 w-5 bg-neutral-200/60"></span></div><div className="flex h-5 items-center gap-1.5 rounded-md border border-border-default/60 bg-white px-2 text-neutral-300"><svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="none" color="currentColor" className=""><path d="M10 6.25C9.68617 6.25 9.40552 6.4454 9.29661 6.73972L8.78077 8.13378C8.08054 10.0261 7.79598 10.7489 7.27245 11.2725C6.74893 11.796 6.02612 12.0805 4.13378 12.7808L2.73972 13.2966C2.4454 13.4055 2.25 13.6862 2.25 14C2.25 14.3138 2.4454 14.5945 2.73972 14.7034L4.13378 15.2192C6.02612 15.9195 6.74893 16.204 7.27245 16.7275C7.79598 17.2511 8.08054 17.9739 8.78077 19.8662L9.29661 21.2603C9.40552 21.5546 9.68617 21.75 10 21.75C10.3138 21.75 10.5945 21.5546 10.7034 21.2603L11.2192 19.8662C11.9195 17.9739 12.204 17.2511 12.7275 16.7275C13.2511 16.204 13.9739 15.9195 15.8662 15.2192L17.2603 14.7034C17.5546 14.5945 17.75 14.3138 17.75 14C17.75 13.6862 17.5546 13.4055 17.2603 13.2966L15.8662 12.7808C13.9739 12.0805 13.2511 11.796 12.7275 11.2725C12.204 10.7489 11.9195 10.0261 11.2192 8.13378L10.7034 6.73972C10.5945 6.4454 10.3138 6.25 10 6.25Z" fill="currentColor"></path><path d="M18 2.25C17.6862 2.25 17.4055 2.4454 17.2966 2.73972L17.0755 3.33717C16.7618 4.18495 16.6705 4.38548 16.528 4.528C16.3855 4.67053 16.185 4.76183 15.3372 5.07553L14.7397 5.29661C14.4454 5.40552 14.25 5.68617 14.25 6C14.25 6.31383 14.4454 6.59448 14.7397 6.70339L15.3372 6.92447C16.185 7.23817 16.3855 7.32947 16.528 7.47199C16.6705 7.61452 16.7618 7.81505 17.0755 8.66283L17.2966 9.26028C17.4055 9.5546 17.6862 9.75 18 9.75C18.3138 9.75 18.5945 9.5546 18.7034 9.26028L18.9245 8.66283C19.2382 7.81505 19.3295 7.61452 19.472 7.47199C19.6145 7.32947 19.8151 7.23817 20.6628 6.92447L21.2603 6.70339C21.5546 6.59448 21.75 6.31383 21.75 6C21.75 5.68617 21.5546 5.40552 21.2603 5.29661L20.6628 5.07553C19.8151 4.76183 19.6145 4.67053 19.472 4.528C19.3295 4.38548 19.2382 4.18495 18.9245 3.33717L18.7034 2.73972C18.5945 2.4454 18.3138 2.25 18 2.25Z" fill="currentColor"></path></svg><span className="block h-1.5 rounded-full bg-neutral-100 w-8 bg-neutral-200/60"></span></div></div><div className="flex h-5 items-center gap-1.5 rounded-md border border-border-default/60 bg-white px-2 text-neutral-300 transition-colors duration-200"><svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="none" color="currentColor" className=""><path d="M14,6 C14,5.448 13.552,5 13,5 L8.5,5 C5.462,5 3,7.462 3,10.5 C3,13.538 5.462,16 8.5,16 L16,16 L16,18 C16,18.377 16.212,18.722 16.549,18.892 C16.886,19.063 17.289,19.029 17.593,18.805 L17.604,18.797 L17.631,18.777 C17.655,18.759 17.689,18.734 17.732,18.701 C17.817,18.637 17.939,18.544 18.084,18.431 C18.374,18.205 18.763,17.892 19.156,17.552 C19.543,17.215 19.956,16.831 20.281,16.464 C20.442,16.282 20.602,16.08 20.727,15.872 C20.836,15.691 21,15.377 21,15 C21,14.623 20.836,14.309 20.727,14.128 C20.602,13.92 20.442,13.718 20.281,13.536 C19.956,13.169 19.543,12.785 19.156,12.448 C18.763,12.108 18.374,11.795 18.084,11.569 C17.939,11.456 17.817,11.363 17.732,11.299 C17.689,11.266 17.655,11.241 17.631,11.223 L17.604,11.203 L17.596,11.197 L17.593,11.195 C17.29,10.971 16.886,10.937 16.549,11.107 C16.212,11.278 16,11.623 16,12 L16,14 L8.5,14 C6.567,14 5,12.433 5,10.5 C5,8.567 6.567,7 8.5,7 L13,7 C13.552,7 14,6.552 14,6 Z" fill="currentColor"></path></svg><span className="block h-1.5 rounded-full bg-neutral-100 w-6 bg-neutral-200/60"></span></div></div></div></div><div className="min-h-0 flex-1 overflow-y-auto pb-3 [scrollbar-width:none] [&amp;::-webkit-scrollbar]:hidden" style={{ maskImage: "linear-gradient(black 0%, black 88%, transparent 100%)" }}></div></div></div><div className="w-full max-w-[440px] overflow-hidden" style={{ height: "60px", marginTop: "16px", opacity: "1", filter: "blur(0px)", transform: "none" }}><div className="grid h-[60px] grid-cols-3 gap-2"><div className="h-[60px] rounded-md border border-border-default/50 p-2.5"><span className="block h-1.5 rounded-full bg-neutral-100 w-12 bg-neutral-200/60"></span><span className="block h-1.5 rounded-full bg-neutral-100 mt-2 w-16"></span><span className="block h-1.5 rounded-full bg-neutral-100 mt-1 w-12"></span></div><div className="h-[60px] rounded-md border border-border-default/50 p-2.5"><span className="block h-1.5 rounded-full bg-neutral-100 w-12 bg-neutral-200/60"></span><span className="block h-1.5 rounded-full bg-neutral-100 mt-2 w-16"></span><span className="block h-1.5 rounded-full bg-neutral-100 mt-1 w-12"></span></div><div className="h-[60px] rounded-md border border-border-default/50 p-2.5"><span className="block h-1.5 rounded-full bg-neutral-100 w-12 bg-neutral-200/60"></span><span className="block h-1.5 rounded-full bg-neutral-100 mt-2 w-16"></span><span className="block h-1.5 rounded-full bg-neutral-100 mt-1 w-12"></span></div></div></div></div></div></div></main></div></div>{/* Soft edge fade shown in the reference image. */}<div
  className="pointer-events-none absolute inset-y-0 right-0 z-20 w-[28%]"
  style={{
    background:
      "linear-gradient(to left, #fafafa 0%, rgba(250,250,250,0.92) 38%, rgba(250,250,250,0.34) 72%, transparent 100%)",
  }}
></div><div
  className="pointer-events-none absolute inset-x-0 bottom-0 z-30 h-[150px]"
  style={{
    background:
      "linear-gradient(to top, #fafafa 0%, rgba(250,250,250,0.98) 20%, rgba(250,250,250,0.86) 44%, rgba(250,250,250,0.38) 72%, transparent 100%)",
  }}
></div></div></div></div>
  );
}