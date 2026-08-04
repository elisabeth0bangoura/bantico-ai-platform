"use client";

import {
  Suspense,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import {
  CornerDownLeft,
  Database,
  ExternalLink,
  Link2,
  Paperclip,
  Plus,
  RotateCcw,
  Search,
  SlidersHorizontal,
} from "lucide-react";
import { getAuth, onAuthStateChanged, type User } from "firebase/auth";

import { app } from "@/lib/firebaseClient";

const BRAND = "#7A74FF";

type Tab = "recent" | "explore";

function cleanId(value: unknown): string {
  if (Array.isArray(value)) return cleanId(value[0]);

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

  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}


type ResolvedDashboardScope = {
  ownerUidForReads: string;
  workspaceId: string;
  businessId: string;
  projectId: string;
};

const EMPTY_DASHBOARD_SCOPE: ResolvedDashboardScope = {
  ownerUidForReads: "",
  workspaceId: "",
  businessId: "",
  projectId: "",
};

const DASHBOARD_SCOPE_CHANGE_EVENTS = [
  "bantico:project-changed",
  "bantico:selected-project-change",
  "bantico:selectedProjectChanged",
  "bantico:workspace-changed",
  "bantico:selected-workspace-change",
  "bantico:selectedWorkspaceChanged",
];

function getFirstSearchValue(keys: string[]) {
  if (typeof window === "undefined") return "";

  const params = new URLSearchParams(window.location.search);

  for (const key of keys) {
    const value = cleanId(params.get(key));
    if (value) return value;
  }

  return "";
}

function getFirstStoredValue(keys: string[]) {
  if (typeof window === "undefined") return "";

  for (const key of keys) {
    try {
      const value = cleanId(window.localStorage.getItem(key));
      if (value) return value;
    } catch {
      return "";
    }
  }

  return "";
}

function resolveDashboardScope(userUid: string): ResolvedDashboardScope {
  const ownerFromUrl = getFirstSearchValue([
    "ownerUidForReads",
    "ownerUid",
    "businessId",
    "business_id",
    "workspaceId",
    "workspace",
    "workspace_id",
    "bid",
    "wid",
  ]);

  const workspaceFromUrl = getFirstSearchValue([
    "workspaceId",
    "workspace",
    "workspace_id",
    "businessId",
    "ownerUidForReads",
    "ownerUid",
    "wid",
  ]);

  const businessFromUrl = getFirstSearchValue([
    "businessId",
    "business_id",
    "ownerUidForReads",
    "ownerUid",
    "workspaceId",
    "bid",
  ]);

  const ownerFromStorage = getFirstStoredValue([
    "ownerUidForReads",
    "ownerUid",
    "businessId",
    "workspaceId",
    "selectedWorkspaceId",
    "bantico:selectedWorkspaceId",
    "bantico:workspaceId",
    "bantico:ownerUid",
  ]);

  const ownerUidForReads =
    ownerFromUrl || ownerFromStorage || cleanId(userUid);

  const workspaceId =
    workspaceFromUrl ||
    getFirstStoredValue([
      "workspaceId",
      "selectedWorkspaceId",
      "bantico:selectedWorkspaceId",
      "bantico:workspaceId",
      "businessId",
      "ownerUidForReads",
      "ownerUid",
    ]) ||
    ownerUidForReads;

  const businessId =
    businessFromUrl ||
    getFirstStoredValue([
      "businessId",
      "ownerUidForReads",
      "ownerUid",
      "workspaceId",
    ]) ||
    workspaceId ||
    ownerUidForReads;

  const projectId =
    getFirstSearchValue([
      "projectIdForReads",
      "projectId",
      "selectedProjectId",
      "currentProjectId",
      "activeProjectId",
      "project",
      "project_id",
      "pid",
    ]) ||
    getFirstStoredValue([
      ...(ownerUidForReads
        ? [`bantico:${ownerUidForReads}:selectedProjectId`]
        : []),
      ...(workspaceId ? [`bantico:${workspaceId}:selectedProjectId`] : []),
      "bantico:selectedProjectId",
      "projectIdForReads",
      "selectedProjectId",
      "currentProjectId",
      "activeProjectId",
      "projectId",
    ]);

  return {
    ownerUidForReads,
    workspaceId,
    businessId,
    projectId,
  };
}

function DashboardScopeLoader() {
  return (
    <div className="flex h-[100dvh] w-full items-center justify-center bg-white">
      <div className="h-5 w-5 animate-spin rounded-full border-2 border-black/10 border-t-[#7A74FF]" />
    </div>
  );
}

function MobileHeader({ onNewChat }: { onNewChat: () => void }) {
  return (
    <div className="flex h-12 items-center border-b border-[#e7e7e5] bg-[#f7f7f6] px-3 md:hidden">
      <img
        src="/Bantico_logo.svg"
        alt="Bantico"
        className="h-7 w-7 object-contain"
      />
      <span className="ml-2 text-[13px] font-semibold text-[#292927]">Bantico</span>
      <button
        type="button"
        onClick={onNewChat}
        className="ml-auto inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-[#dededb] bg-white px-3 text-[12px] font-medium text-[#333331] shadow-[0_1px_2px_rgba(0,0,0,0.03)]"
      >
        <Plus className="h-4 w-4" strokeWidth={1.7} />
        New chat
      </button>
    </div>
  );
}

function TopRightActions({ onNewChat }: { onNewChat: () => void }) {
  return (
    <div className="absolute right-[13px] top-[10px] z-20 hidden items-center gap-[10px] md:flex">
      <button
        type="button"
        className="flex h-7 w-7 items-center justify-center rounded-[6px] text-[#323230] transition hover:bg-black/[0.04]"
        aria-label="Copy page link"
      >
        <Link2 className="h-[15px] w-[15px]" strokeWidth={1.8} />
      </button>
      <button
        type="button"
        onClick={onNewChat}
        className="inline-flex h-[31px] items-center gap-[7px] rounded-[7px] border border-[#dededb] bg-white px-[11px] text-[12px] font-[500] text-[#2f2f2d] shadow-[0_1px_2px_rgba(0,0,0,0.035)] transition hover:bg-[#fafafa]"
      >
        <Plus className="h-[15px] w-[15px]" strokeWidth={1.7} />
        New chat
      </button>
    </div>
  );
}

function SkillCard({ onSelect }: { onSelect: () => void }) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className="group flex h-[51px] w-full items-center rounded-[8px] border border-[#e5e5e2] bg-white px-[9px] text-left shadow-[0_1px_1px_rgba(0,0,0,0.015)] transition hover:border-[#d9d8ff] hover:bg-[#fdfdff]"
    >
      <div className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[7px] border border-[#dededb] bg-[#fafafa] text-[#383835]">
        <Database className="h-[16px] w-[16px]" strokeWidth={1.55} />
      </div>
      <div className="ml-[11px] min-w-0 flex-1">
        <div className="truncate text-[13px] font-[500] leading-[17px] text-[#343432]">
          Add knowledge
        </div>
        <div className="mt-[1px] truncate text-[12px] font-[425] leading-[16px] text-[#8b8b87]">
          Build and maintain a knowledge base from sources like PDFs, images, web research, MCP content, and more.
        </div>
      </div>
      <ExternalLink className="ml-3 hidden h-4 w-4 shrink-0 text-[#a3a39f] group-hover:block" strokeWidth={1.6} />
    </button>
  );
}

function EmptyAgentCenter({
  tab,
  onTabChange,
  onSelectSkill,
}: {
  tab: Tab;
  onTabChange: (tab: Tab) => void;
  onSelectSkill: () => void;
}) {
  return (
    <div className="absolute left-1/2 top-[36.2%] w-[calc(100%-32px)] max-w-[587px] -translate-x-1/2 -translate-y-1/2">
      <div className="mb-[13px] flex items-center gap-[4px]">
        <button
          type="button"
          onClick={() => onTabChange("recent")}
          className={`h-[24px] rounded-[7px] px-[9px] text-[11px] font-[500] transition ${
            tab === "recent"
              ? "bg-[#ededeb] text-[#3d3d3a]"
              : "text-[#888884] hover:bg-black/[0.035] hover:text-[#535350]"
          }`}
        >
          Recent skills
        </button>
        <button
          type="button"
          onClick={() => onTabChange("explore")}
          className={`h-[24px] rounded-[7px] px-[9px] text-[11px] font-[500] transition ${
            tab === "explore"
              ? "bg-[#ededeb] text-[#3d3d3a]"
              : "text-[#888884] hover:bg-black/[0.035] hover:text-[#535350]"
          }`}
        >
          Explore skills
        </button>
      </div>

      {tab === "recent" ? (
        <SkillCard onSelect={onSelectSkill} />
      ) : (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <SkillCard onSelect={onSelectSkill} />
          <button
            type="button"
            className="flex h-[51px] items-center rounded-[8px] border border-[#e5e5e2] bg-white px-[9px] text-left transition hover:border-[#d9d8ff] hover:bg-[#fdfdff]"
          >
            <div className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[7px] border border-[#dededb] bg-[#fafafa] text-[#383835]">
              <Search className="h-[16px] w-[16px]" strokeWidth={1.55} />
            </div>
            <div className="ml-[11px] min-w-0">
              <div className="truncate text-[13px] font-[500] text-[#343432]">Research accounts</div>
              <div className="mt-[1px] truncate text-[12px] text-[#8b8b87]">Find and qualify potential customers.</div>
            </div>
          </button>
        </div>
      )}
    </div>
  );
}

function ChatComposer({
  value,
  onChange,
  onSubmit,
}: {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
}) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const canSend = value.trim().length > 0;

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;

    textarea.style.height = "24px";
    textarea.style.height = `${Math.min(textarea.scrollHeight, 160)}px`;
  }, [value]);

  function submit(event?: FormEvent) {
    event?.preventDefault();
    if (!canSend) return;
    onSubmit();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      submit();
    }
  }

  return (
    <div className="absolute bottom-[10px] left-1/2 z-20 w-[calc(100%-24px)] max-w-[658px] -translate-x-1/2">
      <form
        onSubmit={submit}
        className="relative w-full rounded-[12px] border border-[#e1e1de] bg-white p-[8px] shadow-[0_8px_30px_rgba(0,0,0,0.065),0_1px_2px_rgba(0,0,0,0.04)]"
      >
        <textarea
          ref={textareaRef}
          value={value}
          onChange={(event: ChangeEvent<HTMLTextAreaElement>) =>
            onChange(event.target.value)
          }
          onKeyDown={handleKeyDown}
          rows={1}
          placeholder="Ask Bantico"
          className="block min-h-[24px] max-h-[160px] w-full resize-none overflow-y-auto bg-transparent px-[3px] pb-[3px] pt-[1px] text-[15px] font-[425] leading-[22px] text-[#30302e] outline-none placeholder:text-[#a3a39f] [caret-color:#7A74FF]"
        />

        <div className="mt-[5px] flex h-[28px] items-center justify-between">
          <div className="flex items-center gap-[2px]">
            <button
              type="button"
              className="flex h-7 w-7 items-center justify-center rounded-[6px] text-[#3b3b38] transition hover:bg-black/[0.045]"
              aria-label="Recent prompts"
            >
              <RotateCcw className="h-[16px] w-[16px]" strokeWidth={1.65} />
            </button>
            <button
              type="button"
              className="flex h-7 w-7 items-center justify-center rounded-[6px] text-[#3b3b38] transition hover:bg-black/[0.045]"
              aria-label="Chat controls"
            >
              <SlidersHorizontal className="h-[16px] w-[16px]" strokeWidth={1.65} />
            </button>
          </div>

          <div className="flex items-center gap-[8px]">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex h-7 w-7 items-center justify-center rounded-[6px] text-[#3b3b38] transition hover:bg-black/[0.045]"
              aria-label="Upload file"
            >
              <Paperclip className="h-[17px] w-[17px]" strokeWidth={1.6} />
            </button>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              accept="image/*,application/pdf,text/*,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.json,.csv"
            />

            <button
              type="submit"
              disabled={!canSend}
              className="flex h-7 w-[40px] items-center justify-center rounded-[7px] transition disabled:cursor-default disabled:bg-[#f1f1ef] disabled:text-[#cececa]"
              style={canSend ? { backgroundColor: BRAND, color: "white" } : undefined}
              aria-label="Send message"
            >
              <CornerDownLeft className="h-[17px] w-[17px]" strokeWidth={1.7} />
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}

function BanticoAgentHome({
  user,
  ownerUidForReads,
  workspaceId,
  businessId,
  projectId,
}: {
  user: User;
  ownerUidForReads: string;
  workspaceId: string;
  businessId: string;
  projectId: string;
}) {
  const [tab, setTab] = useState<Tab>("recent");
  const [message, setMessage] = useState("");

  function newChat() {
    setMessage("");
    setTab("recent");
  }

  function submitMessage() {
    const cleanMessage = message.trim();
    if (!cleanMessage) return;

    // Connect this point to your agent endpoint or chat route.
    console.log("Bantico agent message:", cleanMessage);
    setMessage("");
  }

  return (
    <div className="flex h-[100dvh] min-h-0 w-full overflow-hidden bg-white font-sans text-[#30302e] antialiased">
   

      <div className="flex min-w-0 flex-1 flex-col bg-white">
        <MobileHeader onNewChat={newChat} />

        <main className="relative min-h-0 flex-1 overflow-hidden bg-white">
          <TopRightActions onNewChat={newChat} />

          <EmptyAgentCenter
            tab={tab}
            onTabChange={setTab}
            onSelectSkill={() => setMessage("Add knowledge to my Bantico workspace")}
          />

          <ChatComposer
            value={message}
            onChange={setMessage}
            onSubmit={submitMessage}
          />

          <div
            className="hidden"
            data-owner-uid-for-reads={ownerUidForReads}
            data-workspace-id={workspaceId}
            data-business-id={businessId}
            data-project-id={projectId}
            data-user-email={user.email || ""}
          />
        </main>
      </div>
    </div>
  );
}

function DashboardClientContent() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [resolvedScope, setResolvedScope] = useState<ResolvedDashboardScope>(
    EMPTY_DASHBOARD_SCOPE,
  );
  const lastReadableScopeRef = useRef("");

  const ownerUidForReads = resolvedScope.ownerUidForReads;
  const currentWorkspaceId = resolvedScope.workspaceId;
  const businessId = resolvedScope.businessId;
  const currentProjectId = resolvedScope.projectId;

  const readableScopeKey = `${ownerUidForReads || "no-owner"}:${
    currentProjectId || "no-project"
  }`;

  const hasReadableScope = Boolean(
    user && ownerUidForReads && currentProjectId,
  );

  const hasEverHadReadableScope = Boolean(lastReadableScopeRef.current);

  useEffect(() => {
    const auth = getAuth(app);

    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
    });

    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (!authReady) return;

    if (!user) {
      setResolvedScope(EMPTY_DASHBOARD_SCOPE);
      return;
    }

    const authenticatedUserUid = user.uid;

    function refreshScope() {
      setResolvedScope(resolveDashboardScope(authenticatedUserUid));
    }

    refreshScope();

    window.addEventListener("storage", refreshScope);
    window.addEventListener("focus", refreshScope);
    window.addEventListener("popstate", refreshScope);

    for (const eventName of DASHBOARD_SCOPE_CHANGE_EVENTS) {
      window.addEventListener(eventName, refreshScope);
    }

    return () => {
      window.removeEventListener("storage", refreshScope);
      window.removeEventListener("focus", refreshScope);
      window.removeEventListener("popstate", refreshScope);

      for (const eventName of DASHBOARD_SCOPE_CHANGE_EVENTS) {
        window.removeEventListener(eventName, refreshScope);
      }
    };
  }, [authReady, user]);

  useEffect(() => {
    if (!hasReadableScope) return;
    lastReadableScopeRef.current = readableScopeKey;
  }, [hasReadableScope, readableScopeKey]);

  const shouldShowInitialLoader =
    !hasEverHadReadableScope &&
    (!authReady || (Boolean(user) && !hasReadableScope));

  if (shouldShowInitialLoader) return <DashboardScopeLoader />;
  if (!user && authReady) return <DashboardScopeLoader />;

  const pageReady = Boolean(hasReadableScope);

  return (
    <section
      className="relative h-[100dvh] min-h-0 overflow-hidden bg-white"
      data-workspace-id={currentWorkspaceId || ""}
      data-business-id={businessId || ""}
      data-owner-uid-for-reads={ownerUidForReads || ""}
      data-project-id={currentProjectId || ""}
      data-project-id-for-reads={currentProjectId || ""}
    >
      {pageReady && user ? (
        <BanticoAgentHome
          user={user}
          ownerUidForReads={ownerUidForReads}
          workspaceId={currentWorkspaceId}
          businessId={businessId}
          projectId={currentProjectId}
        />
      ) : (
        <DashboardScopeLoader />
      )}
    </section>
  );
}

export default function DashboardClient() {
  return (
    <Suspense fallback={<DashboardScopeLoader />}>
      <DashboardClientContent />
    </Suspense>
  );
}