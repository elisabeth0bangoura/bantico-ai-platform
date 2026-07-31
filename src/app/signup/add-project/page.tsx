"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from "react";
import { useRouter } from "next/navigation";
import { getAuth, onAuthStateChanged, type User } from "firebase/auth";
import { doc, serverTimestamp, setDoc } from "firebase/firestore";
import { getDownloadURL, ref, uploadBytes } from "firebase/storage";
import { app, db, storage } from "../../../lib/firebaseClient";

type StepProjectNameProps = {
  onBack?: () => void;
  onContinue?: (params: { projectId: string; projectName: string }) => void;
};

type BanticoTrackerWindow = Window & {
  bantico?: {
    track?: (event: string, payload?: Record<string, unknown>) => void;
  };
};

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

function fileExt(name?: string, type?: string) {
  const fromName = (name || "").toLowerCase().match(/\.([a-z0-9]+)$/)?.[1];

  if (fromName) {
    return fromName === "jpeg" ? "jpg" : fromName;
  }

  if (type?.startsWith("image/")) {
    const fromType = type.split("/")[1]?.toLowerCase();
    if (fromType) {
      return fromType === "jpeg" ? "jpg" : fromType;
    }
  }

  return "png";
}

function isImageTypeOk(file: File) {
  if (file.type?.startsWith("image/")) return true;

  const ext = file.name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1];

  return !!ext;
}

function getUserDisplayName(user: User | null) {
  return user?.displayName || user?.email?.split("@")?.[0] || "Account owner";
}

function trackBanticoEvent(event: string, payload?: Record<string, unknown>) {
  if (typeof window === "undefined") return;

  const w = window as BanticoTrackerWindow;
  w.bantico?.track?.(event, payload);
}

function ArrowLeftIcon() {
  return (
    <svg
      viewBox="0 0 256 256"
      fill="currentColor"
      className="h-3 w-3"
      aria-hidden="true"
    >
      <path d="M228,128a12,12,0,0,1-12,12H69l51.52,51.51a12,12,0,0,1-17,17l-72-72a12,12,0,0,1,0-17l72-72a12,12,0,0,1,17,17L69,116H216A12,12,0,0,1,228,128Z" />
    </svg>
  );
}

function ImageIcon() {
  return (
    <svg
      viewBox="0 0 256 256"
      fill="currentColor"
      className="h-6 w-6 text-[#7b7f87]"
      aria-hidden="true"
    >
      <path d="M208,32H48A16,16,0,0,0,32,48V208a16,16,0,0,0,16,16H208a16,16,0,0,0,16-16V48A16,16,0,0,0,208,32ZM48,48H208v77.38l-24.69-24.7a16,16,0,0,0-22.62,0L53.37,208H48ZM208,208H76l96-96,36,36v60ZM96,120A24,24,0,1,0,72,96,24,24,0,0,0,96,120Zm0-32a8,8,0,1,1-8,8A8,8,0,0,1,96,88Z" />
    </svg>
  );
}

export default function StepProjectName({
  onBack,
  onContinue,
}: StepProjectNameProps) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement | null>(null);

  const isEmbedded = Boolean(onBack || onContinue);

  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [projectName, setProjectName] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [logoPreviewUrl, setLogoPreviewUrl] = useState<string | null>(null);

  const projectSlug = useMemo(() => slugify(projectName), [projectName]);
  const projectId = projectSlug;

  const initials = useMemo(() => {
    const s = projectName.trim();
    if (!s) return "B";

    const parts = s.split(/\s+/).filter(Boolean);
    const a = parts[0]?.[0] ?? "";
    const b = parts[1]?.[0] ?? "";

    return (a + b).toUpperCase() || s[0]?.toUpperCase() || "B";
  }, [projectName]);

  useEffect(() => {
    const auth = getAuth(app);

    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u);
      setAuthReady(true);

      if (!u) {
        router.replace("/signup");
      }
    });

    return () => unsub();
  }, [router]);

  useEffect(() => {
    return () => {
      if (logoPreviewUrl) {
        URL.revokeObjectURL(logoPreviewUrl);
      }
    };
  }, [logoPreviewUrl]);

  function onPickLogoClick() {
    fileRef.current?.click();
  }

  function onLogoSelected(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0] || null;
    if (!f) return;

    if (!isImageTypeOk(f)) {
      setErr("Please upload an image file.");
      e.target.value = "";
      return;
    }

    if (logoPreviewUrl) {
      URL.revokeObjectURL(logoPreviewUrl);
    }

    setErr(null);
    setLogoFile(f);
    setLogoPreviewUrl(URL.createObjectURL(f));
  }

  async function uploadProjectLogo(
    ownerUid: string,
    currentProjectId: string,
    file: File
  ) {
    const ext = fileExt(file.name, file.type);
    const path = `businesses/${ownerUid}/Projects/${currentProjectId}/logo.${ext}`;
    const r = ref(storage, path);

    await uploadBytes(r, file, {
      contentType: file.type || "image/png",
      cacheControl: "public,max-age=31536000",
    });

    const url = await getDownloadURL(r);

    return { url, path };
  }

  async function saveProjectAndContinue() {
    if (!user) {
      setErr("Not signed in. Please go back and sign in again.");
      return;
    }

    const cleanProjectName = projectName.trim().replace(/\s+/g, " ");

    if (!cleanProjectName) {
      setErr("Please enter your business name.");
      return;
    }

    if (!projectSlug) {
      setErr("Please enter a valid business name.");
      return;
    }

    setBusy(true);
    setErr(null);

    try {
      const ownerUid = user.uid;
      const ownerEmail = user.email ?? null;
      const ownerName = getUserDisplayName(user);

      let logoUrl: string | null = null;
      let logoPath: string | null = null;

      if (logoFile) {
        const uploaded = await uploadProjectLogo(ownerUid, projectId, logoFile);
        logoUrl = uploaded.url;
        logoPath = uploaded.path;
      }

      const projectPayload: Record<string, unknown> = {
        id: projectId,
        projectId,

        ownerUid,
        businessId: ownerUid,

        name: cleanProjectName,
        projectName: cleanProjectName,
        businessName: cleanProjectName,
        slug: projectSlug,

        createdBy: ownerUid,
        createdByUid: ownerUid,
        createdByEmail: ownerEmail,
        createdByName: ownerName,

        trackingBasePath: `/tracking/${ownerUid}/${projectId}`,

        createdFromOnboarding: true,
        status: "active",
        current: true,

        updatedAt: serverTimestamp(),
        createdAt: serverTimestamp(),
      };

      const businessLogoPayload =
        logoUrl && logoPath
          ? {
              logo: {
                url: logoUrl,
                storagePath: logoPath,
                updatedAt: serverTimestamp(),
              },
              logoUrl,
              logoStoragePath: logoPath,
              businessLogoUrl: logoUrl,
              businessLogoStoragePath: logoPath,
            }
          : {};

      if (logoUrl && logoPath) {
        projectPayload.logo = {
          url: logoUrl,
          storagePath: logoPath,
          updatedAt: serverTimestamp(),
        };

        projectPayload.logoUrl = logoUrl;
        projectPayload.logoStoragePath = logoPath;
      }

      await Promise.all([
        setDoc(
          doc(db, "businesses", ownerUid),
          {
            id: ownerUid,
            businessId: ownerUid,
            ownerUid,
            createdBy: ownerUid,

            email: ownerEmail,
            ownerEmail,
            ownerName,

            name: cleanProjectName,
            businessName: cleanProjectName,
            companyName: cleanProjectName,
            displayName: cleanProjectName,

            currentProjectId: projectId,
            currentProjectName: cleanProjectName,
            projectName: cleanProjectName,

            ...businessLogoPayload,

            onboarding: {
              step: "project",
              businessName: cleanProjectName,
              projectName: cleanProjectName,
              currentProjectId: projectId,
              projectCompletedAt: serverTimestamp(),
            },

            status: "active",
            updatedAt: serverTimestamp(),
            createdAt: serverTimestamp(),
          },
          { merge: true }
        ),

        setDoc(
          doc(db, "businesses", ownerUid, "Projects", projectId),
          projectPayload,
          { merge: true }
        ),

        setDoc(
          doc(db, "businesses", ownerUid, "TeamMembers", ownerUid),
          {
            id: ownerUid,
            uid: ownerUid,
            memberUid: ownerUid,

            businessId: ownerUid,
            ownerUid,

            fullName: ownerName,
            name: ownerName,
            email: ownerEmail,

            role: "owner",
            status: "active",

            accessScope: "all_projects",
            projectIds: [],

            joinedAt: serverTimestamp(),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ),

        setDoc(
          doc(db, "users", ownerUid, "businessMemberships", ownerUid),
          {
            id: ownerUid,
            uid: ownerUid,

            businessId: ownerUid,
            ownerUid,

            businessName: cleanProjectName,
            projectName: cleanProjectName,

            fullName: ownerName,
            name: ownerName,
            email: ownerEmail,

            role: "owner",
            status: "active",

            accessScope: "all_projects",
            projectIds: [],

            currentProjectId: projectId,

            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ),

        setDoc(
          doc(db, "users", ownerUid, "prefs", "bantico"),
          {
            lastBusinessId: ownerUid,
            lastProjectId: projectId,
            lastProjectByBusiness: {
              [ownerUid]: projectId,
            },
            lastBusinessName: cleanProjectName,
            lastProjectName: cleanProjectName,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ),
      ]);

      if (typeof window !== "undefined") {
        window.localStorage.setItem("bantico.currentBusinessId", ownerUid);
        window.localStorage.setItem("bantico.businessName", cleanProjectName);
        window.localStorage.setItem(
          `bantico.currentProjectId.${ownerUid}`,
          projectId
        );
      }

      trackBanticoEvent("project_created", {
        userId: ownerUid,
        ownerUid,
        businessId: ownerUid,
        businessName: cleanProjectName,
        projectId,
        projectName: cleanProjectName,
        slug: projectSlug,
        hasLogo: !!logoUrl,
      });

      if (onContinue) {
        onContinue({
          projectId,
          projectName: cleanProjectName,
        });
        return;
      }

      router.push(
        `/signup/add-domain-link?projectId=${encodeURIComponent(projectId)}`
      );
    } catch (e: any) {
      setErr(e?.message || "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  const content = (
    <div className="mx-auto flex w-full max-w-[520px] flex-col gap-8 px-4 pb-8 pt-[128px]">
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onBack || (() => router.back())}
              className="relative inline-flex h-7 items-center justify-center rounded border border-transparent px-2 text-[#111827] transition hover:bg-black/[0.05]"
              aria-label="Go back"
            >
              <ArrowLeftIcon />
            </button>

            <h1 className="font-serif text-3xl font-normal leading-[0.95] tracking-[-0.055em] text-[#111111]">
              Name your business
            </h1>
          </div>

          <p className="max-w-[430px] font-sans text-sm font-normal leading-[1.45] text-[#69707d]">
            This is the name Bantico will use for your workspace, project,
            campaigns, tracked links, and lead activity.
          </p>
        </div>
      </div>

      <form
        className="flex flex-col gap-12"
        onSubmit={(e) => {
          e.preventDefault();

          if (!busy && projectName.trim() && projectSlug) {
            saveProjectAndContinue();
          }
        }}
      >
        <div className="flex flex-col gap-6">
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={onPickLogoClick}
              className="flex h-[72px] w-[72px] shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-full border border-dashed border-[#d8dce3] bg-[#f7f8fa] transition-colors hover:border-[#b8beca] hover:bg-[#eef1f5]"
              aria-label="Upload business logo"
            >
              {logoPreviewUrl ? (
                <img
                  src={logoPreviewUrl}
                  alt="Business logo preview"
                  className="h-full w-full object-cover"
                />
              ) : projectName.trim() ? (
                <span className="text-[20px] font-semibold text-[#7b7f87]">
                  {initials}
                </span>
              ) : (
                <ImageIcon />
              )}
            </button>

            <button
              type="button"
              onClick={onPickLogoClick}
              className="relative inline-flex h-7 items-center justify-center rounded border border-[#d8dce3] bg-white px-2 text-xs font-medium text-[#111827] transition hover:bg-[#f3f4f6]"
            >
              Upload logo
            </button>

            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={onLogoSelected}
            />
          </div>

          <div className="flex w-full flex-col gap-1">
            <label
              htmlFor="projectName"
              className="select-none text-xs font-semibold text-[#111827]"
            >
              Business name
            </label>

            <div className="group relative flex h-[36px] w-full items-center rounded border border-[#d8dce3] bg-white transition hover:border-[#b8beca] focus-within:border-[#111827] focus-within:ring-1 focus-within:ring-[#111827]">
              <input
                id="projectName"
                value={projectName}
                onChange={(e) => {
                  setProjectName(e.target.value);
                  setErr(null);
                }}
                placeholder="My business"
                className="h-full w-full bg-transparent px-3 text-sm text-[#111827] outline-none placeholder:text-[#a0a6b1]"
                autoComplete="organization"
              />
            </div>

            {projectName.trim() && projectSlug ? (
              <p className="mt-2 text-xs leading-[1.4] text-[#69707d]">
                Workspace slug:{" "}
                <span className="font-medium text-[#111827]">
                  {projectSlug}
                </span>
              </p>
            ) : null}

            {err ? <p className="mt-3 text-sm text-rose-600">{err}</p> : null}
          </div>
        </div>

        <button
          type="submit"
          disabled={busy || !projectName.trim() || !projectSlug}
          className="inline-flex h-9 w-fit items-center justify-center rounded border border-transparent bg-[#111827] px-3 text-sm font-medium text-white transition hover:bg-[#252f3f] disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy ? "Saving..." : "Continue"}
        </button>
      </form>
    </div>
  );

  if (!authReady) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-[#F7F7F7]">
        <div className="h-5 w-5 animate-spin rounded-full border-2 border-[#d9dde5] border-t-[#111827]" />
      </div>
    );
  }

  if (isEmbedded) {
    return content;
  }

  return (
    <div className="relative min-h-dvh w-full bg-[#F7F7F7] text-[#111827]">
      <div className="absolute left-0 top-0 flex h-1 w-full items-center bg-white">
        <div className="h-1 w-[33.3333%] bg-[#2563eb] transition-all duration-300" />
        <div className="h-1 flex-1 bg-[#e7e9ee]" />
      </div>

      <div className="absolute left-4 top-4">
        <button
          type="button"
          onClick={() => router.push("/")}
          className="flex items-center gap-2"
          aria-label="Bantico"
        >
          <img
            src="/Bantico_logo.svg"
            className="h-6 w-6 object-contain"
            alt="Bantico"
            draggable={false}
          />
        </button>
      </div>

      {content}
    </div>
  );
}