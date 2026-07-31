"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { getAuth, onAuthStateChanged, type User } from "firebase/auth";
import { doc, serverTimestamp, setDoc } from "firebase/firestore";
import { getDownloadURL, ref, uploadBytes } from "firebase/storage";
import { app, db, storage } from "../../../lib/firebaseClient";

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

function fileExt(name?: string) {
  const m = (name || "").toLowerCase().match(/\.(png|jpg|jpeg|webp)$/);
  return m?.[1] || "png";
}

function isImageTypeOk(type?: string) {
  return (
    type === "image/png" ||
    type === "image/jpeg" ||
    type === "image/webp" ||
    type === "image/jpg"
  );
}

function getUserDisplayName(user: User | null) {
  return (
    user?.displayName ||
    user?.email?.split("@")?.[0] ||
    "Account owner"
  );
}

export default function OnboardingProjectPage() {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement | null>(null);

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
    if (!s) return "E";

    const parts = s.split(/\s+/).filter(Boolean);
    const a = parts[0]?.[0] ?? "";
    const b = parts[1]?.[0] ?? "";

    return (a + b).toUpperCase() || s[0].toUpperCase();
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

  function onLogoSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0] || null;
    if (!f) return;

    if (!isImageTypeOk(f.type)) {
      setErr("Please upload a PNG, JPG, or WEBP image.");
      e.target.value = "";
      return;
    }

    if (f.size > 3 * 1024 * 1024) {
      setErr("Image is too large. Please upload an image under 3MB.");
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
    const ext = fileExt(file.name);
    const path = `businesses/${ownerUid}/Projects/${currentProjectId}/logo.${ext}`;
    const r = ref(storage, path);

    await uploadBytes(r, file, {
      contentType: file.type || "image/png",
      cacheControl: "public,max-age=31536000",
    });

    const url = await getDownloadURL(r);

    return { url, path };
  }

  async function onContinue() {
    if (!user) {
      setErr("Not signed in. Please go back and sign in again.");
      return;
    }

    if (!projectName.trim()) {
      setErr("Please enter your project name.");
      return;
    }

    if (!projectSlug) {
      setErr("Please enter a valid project name.");
      return;
    }

    setBusy(true);
    setErr(null);

    try {
      const ownerUid = user.uid;
      const ownerEmail = user.email ?? null;
      const ownerName = getUserDisplayName(user);
      const cleanProjectName = projectName.trim();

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

      if (logoUrl) {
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

            currentProjectId: projectId,

            onboarding: {
              step: "project",
              currentProjectId: projectId,
              completedAt: serverTimestamp(),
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
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ),
      ]);

      if (typeof window !== "undefined") {
        window.localStorage.setItem("bantico.currentBusinessId", ownerUid);
        window.localStorage.setItem(
          `bantico.currentProjectId.${ownerUid}`,
          projectId
        );
      }

      window.bantico?.track("project_created", {
        userId: ownerUid,
        ownerUid,
        businessId: ownerUid,
        projectId,
        projectName: cleanProjectName,
        slug: projectSlug,
        hasLogo: !!logoUrl,
      });
router.push(
        `/signup/add-domain-link?projectId=${encodeURIComponent(projectId)}`
      );
     /* router.push(
        `/signup/connect-revenue?projectId=${encodeURIComponent(projectId)}`
      ); */
    } catch (e: any) {
      setErr(e?.message || "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  if (!authReady) {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center">
        <div className="h-6 w-6 rounded-full border-2 border-zinc-200 border-t-zinc-500 animate-spin" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-white flex flex-col">
      {/* Top bar */}
      <div className="mx-auto flex w-full max-w-6xl items-center justify-between px-8 pt-8">
        <img src="/Bantico_logo.svg" className="h-7 w-7" alt="Bantico" />

        
          <div className="flex items-center gap-2">
          <span className="h-1.5 w-2 rounded-full bg-brand" />
          <span className="h-1.5 w-2 rounded-full bg-zinc-200" />
          <span className="h-1.5 w-2 rounded-full bg-zinc-200" />
          <span className="h-1.5 w-2 rounded-full bg-zinc-200" />
          <span className="h-1.5 w-2 rounded-full bg-zinc-200" />
            <span className="h-1.5 w-2 rounded-full bg-zinc-200" />
              <span className="h-1.5 w-2 rounded-full bg-zinc-200" />
        </div>

        <div className="flex h-8 w-8 items-center justify-center rounded-full bg-zinc-100 text-xs font-semibold text-zinc-500">
          {user?.email?.[0]?.toUpperCase() ?? "E"}
        </div>
      </div>

      {/* Center */}
      <div className="mx-auto flex w-full max-w-[320px] flex-1 items-center justify-center px-6">
        <div className="w-full max-w-sm text-center">
          <h1 className="text-[20px] font-medium text-zinc-900">
            Set up your project
          </h1>

          <p className="mt-1 text-[13px] text-zinc-400">
            Add your project name. Bantico will use it for your project workspace and tracking links.
          </p>

          {/* Logo uploader */}
          <div className="mt-8 flex justify-center">
            <div className="relative">
              <button
                type="button"
                onClick={onPickLogoClick}
                className="group relative flex h-28 w-28 items-center justify-center overflow-hidden rounded-full bg-zinc-100"
                aria-label="Upload project logo"
              >
                {logoPreviewUrl ? (
                  <img
                    src={logoPreviewUrl}
                    alt="Project logo preview"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <span className="text-2xl font-semibold text-zinc-400">
                    {initials}
                  </span>
                )}

                <div className="pointer-events-none absolute inset-0 opacity-0 transition-opacity group-hover:opacity-100 bg-black/5" />
              </button>

              <div className="pointer-events-none absolute -inset-2 rounded-full border border-dashed border-zinc-200" />

              <input
                ref={fileRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={onLogoSelected}
              />
            </div>
          </div>

          <p className="mt-3 text-[12px] text-zinc-400">
            Click the circle to upload your project logo. This is optional.
          </p>

          {/* Inputs */}
          <div className="mt-6">
            <input
              value={projectName}
              onChange={(e) => setProjectName(e.target.value)}
              placeholder="Project name"
              className="mx-auto w-[420px] max-w-full rounded-2xl bg-zinc-100 px-5 py-3 text-sm text-zinc-900 placeholder:text-zinc-400 outline-none ring-1 ring-transparent focus:bg-white focus:ring-brand/30"
              autoComplete="organization"
              onKeyDown={(e) => {
                if (e.key === "Enter" && !busy && projectName.trim()) {
                  onContinue();
                }
              }}
            />

            {err ? <p className="mt-3 text-sm text-rose-600">{err}</p> : null}

            <button
              onClick={onContinue}
              disabled={busy || !projectName.trim() || !projectSlug}
              className="mx-auto mt-5 block w-[420px] max-w-full rounded-2xl bg-brand py-3.5 text-sm font-medium text-[#F8EBF5] disabled:opacity-50"
            >
              {busy ? "Saving..." : "Continue"}
            </button>
          </div>
        </div>
      </div>

      {/* Footer */}
      <div className="mt-auto pb-10">
        <div className="flex items-center justify-center gap-8 text-[12px] text-zinc-400">
          <button className="hover:text-zinc-600" type="button">
            Terms
          </button>

          <button className="hover:text-zinc-600" type="button">
            Privacy
          </button>
        </div>
      </div>
    </div>
  );
}