"use client";

import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { initFlowbite } from "flowbite";
import { onAuthStateChanged, type User } from "firebase/auth";

import { auth } from "@/lib/firebaseClient";
import { useBanticoScope } from "@/app/(platform)/BanticoScopeProvider";
import ContactList from "./ContactList";

function safeString(value: unknown) {
  const raw = String(value ?? "").trim();

  if (
    !raw ||
    raw === "null" ||
    raw === "undefined" ||
    raw === "false" ||
    raw === "[object Object]"
  ) {
    return "";
  }

  return raw;
}

function persistContactScope({
  ownerUidForReads,
  workspaceIdForReads,
  projectIdForReads,
}: {
  ownerUidForReads: string;
  workspaceIdForReads: string;
  projectIdForReads: string;
}) {
  if (typeof window === "undefined") return;

  try {
    window.localStorage.setItem("ownerUid", ownerUidForReads);
    window.localStorage.setItem(
      "ownerUidForReads",
      ownerUidForReads,
    );

    window.localStorage.setItem(
      "workspaceId",
      workspaceIdForReads,
    );

    window.localStorage.setItem(
      "businessId",
      ownerUidForReads,
    );

    window.localStorage.setItem(
      "selectedWorkspaceId",
      workspaceIdForReads,
    );

    window.localStorage.setItem(
      "bantico:selectedWorkspaceId",
      workspaceIdForReads,
    );

    window.localStorage.setItem(
      "bantico:workspaceId",
      workspaceIdForReads,
    );

    window.localStorage.setItem(
      "bantico:ownerUid",
      ownerUidForReads,
    );

    window.localStorage.setItem(
      "projectId",
      projectIdForReads,
    );

    window.localStorage.setItem(
      "projectIdForReads",
      projectIdForReads,
    );

    window.localStorage.setItem(
      "selectedProjectId",
      projectIdForReads,
    );

    window.localStorage.setItem(
      "currentProjectId",
      projectIdForReads,
    );

    window.localStorage.setItem(
      "activeProjectId",
      projectIdForReads,
    );

    window.localStorage.setItem(
      "bantico:selectedProjectId",
      projectIdForReads,
    );

    window.localStorage.setItem(
      `bantico:${workspaceIdForReads}:selectedProjectId`,
      projectIdForReads,
    );

    window.localStorage.setItem(
      `bantico:${ownerUidForReads}:selectedProjectId`,
      projectIdForReads,
    );
  } catch {
    // Local storage may be unavailable in private or restricted browsers.
  }
}

function ProjectScopeLoader() {
  return (
    <div className="flex h-full min-h-0 w-full items-center justify-center overflow-hidden rounded-[18px] border border-[#e7e4dc] bg-white shadow-[0_1px_0_rgba(0,0,0,0.04),0_18px_60px_rgba(0,0,0,0.045)]">
      <div className="h-6 w-6 animate-spin rounded-full border-2 border-black/10 border-t-black/40" />
    </div>
  );
}

export default function ContactClient() {
  const {
    ownerUidForReads: scopeOwnerUidForReads,
    workspaceId: scopeWorkspaceId,
    businessId: scopeBusinessId,
    projectIdForReads: scopeProjectIdForReads,
    projectId: scopeProjectId,
    loading: scopeLoading,
    isReady: scopeReady,
  } = useBanticoScope();

  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const lastReadableScopeRef = useRef("");

  const ownerUidForReads =
    safeString(scopeOwnerUidForReads) ||
    safeString(scopeBusinessId) ||
    safeString(scopeWorkspaceId);

  const workspaceIdForReads =
    safeString(scopeWorkspaceId) ||
    safeString(scopeBusinessId) ||
    ownerUidForReads;

  const currentProjectId =
    safeString(scopeProjectIdForReads) ||
    safeString(scopeProjectId);

  const readableScopeKey = `${
    ownerUidForReads || "no-owner"
  }:${currentProjectId || "no-project"}`;

  const hasReadableScope = Boolean(
    user &&
      scopeReady &&
      ownerUidForReads &&
      currentProjectId,
  );

  const hasEverHadReadableScope = Boolean(
    lastReadableScopeRef.current,
  );

  useEffect(() => {
    initFlowbite();
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(
      auth,
      (nextUser) => {
        setUser(nextUser);
        setAuthReady(true);
      },
    );

    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (!hasReadableScope) return;

    lastReadableScopeRef.current = readableScopeKey;

    persistContactScope({
      ownerUidForReads,
      workspaceIdForReads,
      projectIdForReads: currentProjectId,
    });
  }, [
    hasReadableScope,
    readableScopeKey,
    ownerUidForReads,
    workspaceIdForReads,
    currentProjectId,
  ]);

  const shouldShowInitialLoader =
    !hasEverHadReadableScope &&
    (!authReady ||
      scopeLoading ||
      !scopeReady ||
      (Boolean(user) && !hasReadableScope));

  if (shouldShowInitialLoader) {
    return <ProjectScopeLoader />;
  }

  if (!user && authReady) {
    return <ProjectScopeLoader />;
  }

  const pageReady = Boolean(hasReadableScope);

  return (
    <div
      className={[
        "bantico-campaigns-shell relative h-full min-h-0 w-full overflow-hidden rounded-[18px] border border-[#F7F7F7] bg-white text-[var(--fg-3)] antialiased shadow-[0px_1px_4px_0px_rgba(20,20,20,0.15)]",
        "[-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
      ].join(" ")}
      style={
        {
          fontFamily:
            '"OpenRunde","Inter",ui-sans-serif,system-ui,sans-serif',
          letterSpacing: "-0.02em",

          ["--background" as string]: "#ffffff",
          ["--background-subtle" as string]: "#fafafa",

          ["--bg-1" as string]: "#ffffff",
          ["--bg-2" as string]: "#f5f5f5",
          ["--bg-3" as string]: "#f0f0f0",
          ["--bg-4" as string]: "#e8e8e8",

          ["--fg-1" as string]: "#b3b3b3",
          ["--fg-2" as string]: "#999999",
          ["--fg-3" as string]: "#666666",
          ["--fg-4" as string]: "#181925",

          ["--bg-a1" as string]: "rgba(0,0,0,0.03)",
          ["--bg-a2" as string]: "rgba(0,0,0,0.05)",
          ["--bg-a3" as string]: "rgba(0,0,0,0.08)",

          ["--fg-4-10" as string]:
            "rgba(24,25,37,0.10)",

          ["--purple-2" as string]: "#dad9fc",
          ["--purple-4" as string]: "#918df6",
        } as CSSProperties
      }
    >
      <style>{`
        .bantico-campaigns-shell {
          -ms-overflow-style: none;
          scrollbar-width: none;
        }

        .bantico-campaigns-shell::-webkit-scrollbar {
          width: 0px;
          height: 0px;
          display: none;
        }

        .bantico-campaigns-shell .hide-scrollbar,
        .bantico-campaigns-shell .campaign-table-scroll,
        .bantico-campaigns-shell .campaign-leads-scroll {
          -ms-overflow-style: none;
          scrollbar-width: none;
        }

        .bantico-campaigns-shell
          .hide-scrollbar::-webkit-scrollbar,
        .bantico-campaigns-shell
          .campaign-table-scroll::-webkit-scrollbar,
        .bantico-campaigns-shell
          .campaign-leads-scroll::-webkit-scrollbar {
          width: 0px;
          height: 0px;
          display: none;
        }
      `}</style>

      <div className="relative flex h-full min-h-0 min-w-0 flex-col overflow-hidden">
        {pageReady ? (
          <ContactList />
        ) : (
          <ProjectScopeLoader />
        )}
      </div>
    </div>
  );
}