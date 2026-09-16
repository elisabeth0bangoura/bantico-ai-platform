"use client";

import React, { useEffect, useMemo } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { Check } from "lucide-react";
import DeleteWorkspaceButton from "./DeleteWorkspaceButton";
import { doc, getDoc, serverTimestamp, setDoc } from "firebase/firestore";
import { onAuthStateChanged, type User } from "firebase/auth";

import { auth, db } from "@/lib/firebaseClient";

type GeneralSettingsSectionProps = {
  selectedProjectId?: string;
};

// ─── Project helpers ──────────────────────────────────────────────────────────

function routeParamToString(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0]?.trim() ?? "";
  return value?.trim() ?? "";
}

function getStoredProjectId() {
  if (typeof window === "undefined") return "";

  return (
    window.localStorage.getItem("bantico:selectedProjectId")?.trim() ||
    window.localStorage.getItem("selectedProjectId")?.trim() ||
    window.localStorage.getItem("projectId")?.trim() ||
    ""
  );
}

function resolveProjectId(params: {
  selectedProjectId?: string;
  searchParams: ReturnType<typeof useSearchParams>;
  routeParams: Record<string, string | string[] | undefined>;
}) {
  const { selectedProjectId, searchParams, routeParams } = params;

  return (
    selectedProjectId?.trim() ||
    searchParams.get("projectId")?.trim() ||
    searchParams.get("project")?.trim() ||
    searchParams.get("pid")?.trim() ||
    routeParamToString(routeParams.projectId) ||
    routeParamToString(routeParams.project) ||
    routeParamToString(routeParams.pid) ||
    routeParamToString(routeParams.id) ||
    getStoredProjectId() ||
    ""
  );
}

function normalizeDomain(domain: string) {
  return domain
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/^www\./i, "")
    .replace(/\/+$/g, "")
    .toLowerCase();
}

function websiteUrlToDomainHost(websiteUrl: string) {
  return normalizeDomain(websiteUrl);
}

function normalizeWebsiteUrl(value: string) {
  const clean = value.trim();

  if (!clean) return "";

  if (/^https?:\/\//i.test(clean)) {
    return clean.replace(/\/+$/g, "");
  }

  return `https://${clean.replace(/\/+$/g, "")}`;
}

function getProjectRef(userId: string, projectId: string) {
  return doc(db, "businesses", userId, "Projects", projectId);
}

function getProjectSettingsRef(userId: string, projectId: string) {
  return doc(
    db,
    "businesses",
    userId,
    "Projects",
    projectId,
    "settings",
    "general"
  );
}

function projectIdToDisplayName(projectId: string) {
  return projectId
    .trim()
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

// ─── Primitives ───────────────────────────────────────────────────────────────

function Card({ children }: { children: React.ReactNode }) {
  return <div className="rounded-[18px] bg-white shadow-sm">{children}</div>;
}

function CardBody({ children }: { children: React.ReactNode }) {
  return <div className="px-5 py-5 sm:px-6">{children}</div>;
}

function CardFooter({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 border-t border-black/[0.05] px-5 py-3.5 sm:px-6">
      {children}
    </div>
  );
}

function CardTitle({ children }: { children: React.ReactNode }) {
  return (
    <div className="text-[14px] font-semibold tracking-[-0.02em] text-[#111]">
      {children}
    </div>
  );
}

function CardDesc({ children }: { children: React.ReactNode }) {
  return (
    <p className="mt-0.5 text-[13px] leading-[1.45] text-black/40">
      {children}
    </p>
  );
}

function Input({
  value,
  onChange,
  placeholder,
  type = "text",
  prefix,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  type?: string;
  prefix?: string;
}) {
  return (
    <div className="relative mt-3">
      {prefix ? (
        <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[14px] text-black/30">
          {prefix}
        </span>
      ) : null}

      <input
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="h-[42px] w-full rounded-[12px] bg-[#f5f5f5] px-3.5 text-[14px] text-[#111] outline-none placeholder:text-black/25"
        style={{ paddingLeft: prefix ? "1.75rem" : undefined }}
      />
    </div>
  );
}

function SaveButton({
  saving,
  saved,
  onClick,
  disabled = false,
}: {
  saving: boolean;
  saved: boolean;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={saving || disabled}
      className="inline-flex h-[34px] items-center gap-1.5 rounded-full bg-white px-4 text-[13px] font-medium text-[#111] shadow-sm transition hover:bg-black/[0.02] disabled:opacity-50"
    >
      {saving ? (
        <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-black/20 border-t-black/60" />
      ) : saved ? (
        <Check className="h-3.5 w-3.5 text-green-500" strokeWidth={2.5} />
      ) : null}

      {saving ? "Saving" : saved ? "Saved" : "Save"}
    </button>
  );
}

// ─── Main ─────────────────────────────────────────────────────────────────────

export default function GeneralSettingsSection({
  selectedProjectId,
}: GeneralSettingsSectionProps) {
  const searchParams = useSearchParams();
  const routeParams = useParams<Record<string, string | string[] | undefined>>();

  const projectId = useMemo(
    () => resolveProjectId({ selectedProjectId, searchParams, routeParams }),
    [selectedProjectId, searchParams, routeParams]
  );

  const [user, setUser] = React.useState<User | null>(null);
  const [savingKey, setSavingKey] = React.useState<string | null>(null);
  const [savedKey, setSavedKey] = React.useState<string | null>(null);

  const [projectName, setProjectName] = React.useState("");
  const [websiteUrl, setWebsiteUrl] = React.useState("");
  const [publicStats, setPublicStats] = React.useState(false);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
    });

    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (!user || !projectId) return;

    const userId = user.uid;
    let cancelled = false;

    async function loadProjectSettings() {
      const settingsRef = getProjectSettingsRef(userId, projectId);
      const projectRef = getProjectRef(userId, projectId);

      const [projectSnap, settingsSnap] = await Promise.all([
        getDoc(projectRef),
        getDoc(settingsRef),
      ]);

      if (cancelled) return;

      const projectData = projectSnap.exists() ? projectSnap.data() : {};
      const settingsData = settingsSnap.exists() ? settingsSnap.data() : {};

      const realProjectName = String(
        projectData.name ||
          projectData.projectName ||
          settingsData.projectName ||
          projectIdToDisplayName(projectId) ||
          ""
      );

      setProjectName(realProjectName);

      const realWebsiteUrl = String(
        settingsData.websiteUrl ||
          projectData.websiteUrl ||
          projectData.domain ||
          projectData.business_domain_link ||
          ""
      );

      setWebsiteUrl(realWebsiteUrl);

      if (settingsData.publicStats !== undefined) {
        setPublicStats(Boolean(settingsData.publicStats));
      } else if (projectData.publicStats !== undefined) {
        setPublicStats(Boolean(projectData.publicStats));
      } else {
        setPublicStats(false);
      }
    }

    loadProjectSettings().catch((error) => {
      console.error("Failed to load project settings:", error);
    });

    return () => {
      cancelled = true;
    };
  }, [user, projectId]);

  async function handleSave(key: string) {
    setSavingKey(key);
    setSavedKey(null);

    const userId = user?.uid;

    if (userId && projectId) {
      const settingsRef = getProjectSettingsRef(userId, projectId);
      const projectRef = getProjectRef(userId, projectId);

      if (key === "project-name") {
        await setDoc(
          settingsRef,
          {
            projectName,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );

        await setDoc(
          projectRef,
          {
            name: projectName,
            projectName,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      }

      if (key === "website") {
        const cleanWebsiteUrl = normalizeWebsiteUrl(websiteUrl);
        const domainHost = websiteUrlToDomainHost(cleanWebsiteUrl);

        await setDoc(
          settingsRef,
          {
            websiteUrl: cleanWebsiteUrl,
            domainHost,
            publicStats,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );

        await setDoc(
          projectRef,
          {
            websiteUrl: cleanWebsiteUrl,
            domain: cleanWebsiteUrl,
            business_domain_link: cleanWebsiteUrl,
            domainHost,
            publicStats,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );

        setWebsiteUrl(cleanWebsiteUrl);
      }
    }

    setSavingKey(null);
    setSavedKey(key);

    setTimeout(() => {
      setSavedKey((current) => (current === key ? null : current));
    }, 1800);
  }

  if (!projectId) {
    return (
      <Card>
        <CardBody>
          <CardTitle>No project selected</CardTitle>
          <CardDesc>
            Open this settings page from a project so Bantico knows which
            project to update.
          </CardDesc>
        </CardBody>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardBody>
          <CardTitle>Project name</CardTitle>
          <CardDesc>The name of your project.</CardDesc>

          <Input
            value={projectName}
            onChange={(value) => setProjectName(value.slice(0, 30))}
            placeholder="My Project"
          />
        </CardBody>

        <CardFooter>
          <span className="text-[12px] text-black/30">
            Maximum of 30 characters
          </span>

          <SaveButton
            saving={savingKey === "project-name"}
            saved={savedKey === "project-name"}
            disabled={!user || !projectId || !projectName.trim()}
            onClick={() => handleSave("project-name")}
          />
        </CardFooter>
      </Card>

      <Card>
        <CardBody>
          <CardTitle>Delete project</CardTitle>
          <CardDesc>
            Permanently delete this Bantico project. This action is practically
            immediate, and cannot be undone.
          </CardDesc>
        </CardBody>

        <CardFooter>
          <span className="text-[12px] text-black/30">
            Proceed with caution
          </span>

          <DeleteWorkspaceButton
            selectedProjectId={projectId}
            buttonLabel="Delete"
            title="Delete project"
            description="Permanently delete this Bantico project. This action is immediate and cannot be undone."
            confirmTitle="You are about to delete this project"
            confirmDescription="This action cannot be undone. This will remove this project from your workspace."
          />
        </CardFooter>
      </Card>
    </div>
  );
}
