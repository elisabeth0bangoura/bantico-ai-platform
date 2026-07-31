"use client";

import {
  Suspense,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import {
  Bell,
  BookOpen,
  Boxes,
  Building2,
  CalendarDays,
  ChevronLeft,
  CircleHelp,
  Clock3,
  CornerDownLeft,
  Database,
  ExternalLink,
  Link2,
  ListFilter,
  ListPlus,
  MessageCircle,
  MoreHorizontal,
  Paperclip,
  Plus,
  RotateCcw,
  Search,
  SlidersHorizontal,
  SquareCheckBig,
  StickyNote,
  UserRound,
} from "lucide-react";
import { getAuth, onAuthStateChanged, type User } from "firebase/auth";

import { app } from "@/lib/firebaseClient";
import { useBanticoScope } from "@/app/(platform)/BanticoScopeProvider";

const BRAND = "#7A74FF";

type Tab = "recent" | "explore";

type NavItem = {
  label: string;
  Icon: typeof Clock3;
  badge?: string;
};

const PRIMARY_NAV: NavItem[] = [
  { label: "Up next", Icon: Clock3 },
  { label: "Notifications", Icon: Bell, badge: "1" },
  { label: "Knowledge", Icon: BookOpen },
  { label: "Skills", Icon: Boxes },
];

const CHAT_ITEMS = [
  "I have a new ICP they are fre...",
  "Give me people who would ...",
  "find me potential customers",
  "Add knowledge",
  "Add knowledge",
];

const RECORD_ITEMS: NavItem[] = [
  { label: "Accounts", Icon: Building2 },
  { label: "Opportunities", Icon: Link2 },
  { label: "Contacts", Icon: UserRound },
];

const RESOURCE_ITEMS: NavItem[] = [
  { label: "Tasks", Icon: SquareCheckBig },
  { label: "Meetings", Icon: CalendarDays },
  { label: "Notes", Icon: StickyNote },
];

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

function getDisplayName(user: User) {
  const displayName = user.displayName?.trim();
  if (displayName) return displayName;

  const emailName = user.email?.split("@")[0]?.trim();
  if (!emailName) return "Bantico User";

  return emailName
    .replace(/[._-]+/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function getInitials(user: User) {
  const name = getDisplayName(user);
  const parts = name.split(/\s+/).filter(Boolean);

  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }

  return name.slice(0, 2).toUpperCase() || "BA";
}

function DashboardScopeLoader() {
  return (
    <div className="flex h-[100dvh] w-full items-center justify-center bg-white">
      <div className="h-5 w-5 animate-spin rounded-full border-2 border-black/10 border-t-[#7A74FF]" />
    </div>
  );
}

function SidebarRow({
  item,
  collapsed,
}: {
  item: NavItem;
  collapsed: boolean;
}) {
  const { Icon, label, badge } = item;

  return (
    <button
      type="button"
      title={collapsed ? label : undefined}
      className={`group flex h-[29px] w-full items-center rounded-[6px] text-[13px] font-[425] text-[#3d3d3b] transition hover:bg-black/[0.045] ${
        collapsed ? "justify-center px-0" : "px-[9px]"
      }`}
    >
      <Icon className="h-[16px] w-[16px] shrink-0 text-[#4b4b48]" strokeWidth={1.75} />

      {!collapsed ? (
        <>
          <span className="ml-[9px] min-w-0 flex-1 truncate text-left">{label}</span>
          {badge ? (
            <span className="ml-2 flex h-[19px] min-w-[19px] items-center justify-center rounded-[5px] bg-[#e8f1ff] px-1 text-[10px] font-medium text-[#5394e5]">
              {badge}
            </span>
          ) : null}
        </>
      ) : null}
    </button>
  );
}

function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <div className="mb-[4px] mt-[19px] px-[9px] text-[11px] font-[425] text-[#777774]">
      {children}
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
          onChange={(event) => onChange(event.target.value)}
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
  const [collapsed, setCollapsed] = useState(false);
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
  const banticoScope = useBanticoScope();

  const {
    ownerUidForReads: scopeOwnerUidForReads,
    ownerUid: scopeOwnerUid,
    workspaceId: scopeWorkspaceId,
    businessId: scopeBusinessId,
    projectIdForReads: scopeProjectIdForReads,
    projectId: scopeProjectId,
    loading: scopeLoading,
    isReady: scopeReady,
  } = banticoScope;

  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const lastReadableScopeRef = useRef("");

  const ownerUidForReads =
    cleanId(scopeOwnerUidForReads) ||
    cleanId(scopeOwnerUid) ||
    cleanId(scopeBusinessId) ||
    cleanId(scopeWorkspaceId);

  const currentWorkspaceId =
    cleanId(scopeWorkspaceId) || cleanId(scopeBusinessId) || ownerUidForReads;

  const businessId =
    cleanId(scopeBusinessId) || currentWorkspaceId || ownerUidForReads;

  const currentProjectId =
    cleanId(scopeProjectIdForReads) || cleanId(scopeProjectId);

  const readableScopeKey = `${ownerUidForReads || "no-owner"}:${
    currentProjectId || "no-project"
  }`;

  const hasReadableScope = Boolean(
    user && scopeReady && ownerUidForReads && currentProjectId,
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
    if (!hasReadableScope) return;
    lastReadableScopeRef.current = readableScopeKey;
  }, [hasReadableScope, readableScopeKey]);

  const shouldShowInitialLoader =
    !hasEverHadReadableScope &&
    (!authReady ||
      scopeLoading ||
      !scopeReady ||
      (Boolean(user) && !hasReadableScope));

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