"use client";

import React, { useEffect, useMemo } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { Check, Copy } from "lucide-react";
import { doc, getDoc, serverTimestamp, setDoc } from "firebase/firestore";
import { onAuthStateChanged, type User } from "firebase/auth";

import { auth, db } from "@/lib/firebaseClient";

type ApiSettingsSectionProps = {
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

function getProjectRef(userId: string, projectId: string) {
  return doc(db, "businesses", userId, "Projects", projectId);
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

function Readonly({ value, mono = false }: { value: string; mono?: boolean }) {
  return (
    <div
      className={`mt-3 flex min-h-[42px] items-center rounded-[12px] bg-[#f5f5f5] px-3.5 text-[13px] text-black/40 select-all ${
        mono ? "font-mono text-[12px]" : ""
      }`}
    >
      {value}
    </div>
  );
}

function CopyButton({ text, label }: { text: string; label?: string }) {
  const [copied, setCopied] = React.useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(text);
    } catch {}

    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  }

  return (
    <button
      type="button"
      onClick={handleCopy}
      disabled={!text}
      className="inline-flex h-[34px] items-center gap-1.5 rounded-full bg-white px-4 text-[13px] font-medium text-[#111] shadow-sm transition hover:bg-black/[0.02] disabled:opacity-50"
    >
      {copied ? (
        <Check className="h-3.5 w-3.5 text-green-500" strokeWidth={2.5} />
      ) : (
        <Copy className="h-3.5 w-3.5" strokeWidth={1.8} />
      )}

      {copied ? "Copied" : label ?? "Copy"}
    </button>
  );
}

// ─── Main ─────────────────────────────────────────────────────────────────────

export default function ApiSettingsSection({
  selectedProjectId,
}: ApiSettingsSectionProps) {
  const searchParams = useSearchParams();
  const routeParams = useParams<Record<string, string | string[] | undefined>>();

  const projectId = useMemo(
    () => resolveProjectId({ selectedProjectId, searchParams, routeParams }),
    [selectedProjectId, searchParams, routeParams]
  );

  const [user, setUser] = React.useState<User | null>(null);
  const [projectToken, setProjectToken] = React.useState("");

  const appDomain =
    process.env.NEXT_PUBLIC_APP_URL || "https://app.bantico.com";

  const trackingSnippet = `<script>
  window.BANTICO_TOKEN="${projectToken || projectId}";
</script>
<script src="${appDomain}/bantico.js" async></script>`;

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
    });

    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (!user || !projectId) {
      setProjectToken("");
      return;
    }

    const userId = user.uid;
    let cancelled = false;

    async function loadProjectToken() {
      const projectRef = getProjectRef(userId, projectId);
      const projectSnap = await getDoc(projectRef);
      const projectData = projectSnap.exists() ? projectSnap.data() : {};

      if (cancelled) return;

      const existingToken = String(
        projectData.projectToken ||
          projectData.workspaceToken ||
          projectData.trackingToken ||
          ""
      );

      if (existingToken) {
        setProjectToken(existingToken);
        return;
      }

      const token =
        typeof crypto !== "undefined" && "randomUUID" in crypto
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

      await setDoc(
        projectRef,
        {
          projectToken: token,
          workspaceToken: token,
          trackingToken: token,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );

      if (!cancelled) {
        setProjectToken(token);
      }
    }

    loadProjectToken().catch((error) => {
      console.error("Failed to load project token:", error);
    });

    return () => {
      cancelled = true;
    };
  }, [user, projectId]);

  if (!projectId) {
    return (
      <Card>
        <CardBody>
          <CardTitle>No project selected</CardTitle>
          <CardDesc>
            Open this settings page from a project so Bantico knows which
            project to install.
          </CardDesc>
        </CardBody>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardBody>
          <CardTitle>Project token</CardTitle>
          <CardDesc>
            Used to identify this project when Bantico receives tracking events.
          </CardDesc>

          <Readonly value={projectToken || "Loading…"} mono />
        </CardBody>

        <CardFooter>
          <span className="text-[12px] text-black/30">
            Project-specific tracking token
          </span>

          <CopyButton text={projectToken} />
        </CardFooter>
      </Card>

      <Card>
        <CardBody>
          <CardTitle>Tracking script</CardTitle>
          <CardDesc>
            Paste this on your website just before &lt;/body&gt; to track this
            project.
          </CardDesc>

          <div className="mt-3 rounded-[12px] bg-[#f5f5f5] px-4 py-3">
            <pre className="whitespace-pre-wrap break-all font-mono text-[11px] leading-[1.6] text-black/50">
              {trackingSnippet}
            </pre>
          </div>
        </CardBody>

        <CardFooter>
          <span className="text-[12px] text-black/30">
            Website install snippet
          </span>

          <CopyButton text={trackingSnippet} label="Copy snippet" />
        </CardFooter>
      </Card>
    </div>
  );
}
