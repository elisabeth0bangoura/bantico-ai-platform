"use client";

import {
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Bell,
  CalendarDays,
  ChevronDown,
  Flame,
  Globe2,
  Mail,
  MessageSquareText,
  MousePointerClick,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Zap,
} from "lucide-react";
import { getAuth, onAuthStateChanged, type User } from "firebase/auth";

import { app } from "@/lib/firebaseClient";
import VisitorsChartView from "./Chart_Dashboard/VisitorsChartView";
import TopStats, { type DashboardTopStat } from "@/components/Home/Top_Stats/page";

type DashboardMode = "outreach" | "analysis";
type DashboardPeriod = "7 days" | "30 days" | "90 days";

type MetricRow = {
  label: string;
  value: number;
  color: string;
};

type RecentReply = {
  company: string;
  email: string;
  preview: string;
  classification: "Interested" | "Question" | "Not interested";
};

type DashboardSummary = {
  emailsSent: number;
  interestedReplies: number;
  runningCampaigns: number;
  sitesAnalyzed: number;
};

type DashboardSummaryDeltas = {
  emailsSent: number;
  interestedReplies: number;
  runningCampaigns: number;
  sitesAnalyzed: number;
};

const ACCENT = "#513EEB";
const ACCENT_SOFT = "#9281F9";
const SUCCESS = "#30B83D";
const WARNING = "#F59E0B";
const DANGER = "#DB2223";
const NEUTRAL = "#D7D9DF";
const TEXT = "#17181D";

const OUTREACH_SENT_BY_PERIOD: Record<DashboardPeriod, number[]> = {
  "7 days": [14, 28, 43, 71, 103, 142, 184],
  "30 days": [
    8, 18, 31, 44, 60, 79, 101, 126, 154, 181,
    211, 242, 276, 312, 349, 389, 430, 474, 519, 566,
    614, 663, 713, 764, 816, 869, 923, 978, 1034, 1091,
  ],
  "90 days": [
    18, 34, 51, 72, 96, 121, 149, 180, 214, 251,
    291, 334, 380, 429, 481, 536, 594, 655, 719, 786,
    856, 929, 1005, 1084, 1166, 1251, 1339, 1430, 1524, 1621,
    1721, 1824, 1930, 2039, 2151, 2266, 2384, 2505, 2629, 2756,
    2886, 3019, 3155, 3294, 3436,
  ],
};

const OUTREACH_OPENED_BY_PERIOD: Record<DashboardPeriod, number[]> = {
  "7 days": [8, 17, 29, 45, 67, 93, 121],
  "30 days": [
    4, 10, 18, 27, 38, 51, 67, 85, 104, 124,
    146, 169, 194, 220, 247, 276, 306, 338, 371, 405,
    440, 476, 513, 551, 590, 630, 671, 713, 756, 800,
  ],
  "90 days": [
    10, 19, 29, 41, 55, 70, 87, 106, 127, 150,
    175, 202, 231, 262, 295, 330, 367, 406, 447, 490,
    535, 582, 631, 682, 735, 790, 847, 906, 967, 1030,
    1095, 1162, 1231, 1302, 1375, 1450, 1527, 1606, 1687, 1770,
    1855, 1942, 2031, 2122, 2215,
  ],
};

const ANALYSIS_SITES_BY_PERIOD: Record<DashboardPeriod, number[]> = {
  "7 days": [3, 6, 8, 11, 15, 19, 24],
  "30 days": [
    0, 1, 1, 2, 3, 4, 5, 6, 7, 8,
    9, 10, 11, 12, 13, 14, 15, 16, 17, 18,
    19, 20, 21, 22, 23, 23, 24, 24, 24, 24,
  ],
  "90 days": [
    1, 2, 3, 4, 5, 7, 9, 11, 13, 15,
    18, 21, 24, 27, 30, 33, 36, 39, 42, 45,
    48, 51, 54, 57, 60, 63, 66, 69, 72, 75,
    78, 81, 84, 87, 90, 93, 96, 99, 102, 105,
    108, 112, 116, 121, 126,
  ],
};

const ANALYSIS_STRONG_BY_PERIOD: Record<DashboardPeriod, number[]> = {
  "7 days": [1, 2, 3, 5, 7, 9, 12],
  "30 days": [
    0, 0, 1, 1, 1, 2, 2, 3, 3, 4,
    4, 5, 5, 6, 6, 7, 7, 8, 8, 9,
    9, 10, 10, 11, 11, 11, 12, 12, 12, 12,
  ],
  "90 days": [
    0, 1, 1, 2, 2, 3, 4, 5, 6, 7,
    8, 9, 10, 11, 12, 13, 14, 15, 16, 17,
    18, 19, 20, 21, 22, 23, 24, 25, 26, 27,
    28, 29, 30, 31, 32, 33, 34, 35, 36, 37,
    38, 39, 40, 41, 42,
  ],
};

const SUMMARY_BY_PERIOD: Record<DashboardPeriod, DashboardSummary> = {
  "7 days": {
    emailsSent: 184,
    interestedReplies: 8,
    runningCampaigns: 2,
    sitesAnalyzed: 24,
  },
  "30 days": {
    emailsSent: 1091,
    interestedReplies: 24,
    runningCampaigns: 3,
    sitesAnalyzed: 24,
  },
  "90 days": {
    emailsSent: 3436,
    interestedReplies: 61,
    runningCampaigns: 4,
    sitesAnalyzed: 126,
  },
};

const SUMMARY_DELTAS_BY_PERIOD: Record<
  DashboardPeriod,
  DashboardSummaryDeltas
> = {
  "7 days": {
    emailsSent: 18,
    interestedReplies: 12,
    runningCampaigns: 0,
    sitesAnalyzed: 9,
  },
  "30 days": {
    emailsSent: 24,
    interestedReplies: 18,
    runningCampaigns: 50,
    sitesAnalyzed: 14,
  },
  "90 days": {
    emailsSent: 42,
    interestedReplies: 31,
    runningCampaigns: 33,
    sitesAnalyzed: 28,
  },
};

const CAMPAIGN_METRICS_BY_PERIOD: Record<DashboardPeriod, MetricRow[]> = {
  "7 days": [
    { label: "Sent", value: 184, color: ACCENT },
    { label: "Opened", value: 121, color: SUCCESS },
    { label: "Clicked", value: 31, color: ACCENT_SOFT },
    { label: "Bounced", value: 3, color: DANGER },
  ],
  "30 days": [
    { label: "Sent", value: 1091, color: ACCENT },
    { label: "Opened", value: 800, color: SUCCESS },
    { label: "Clicked", value: 164, color: ACCENT_SOFT },
    { label: "Bounced", value: 19, color: DANGER },
  ],
  "90 days": [
    { label: "Sent", value: 3436, color: ACCENT },
    { label: "Opened", value: 2215, color: SUCCESS },
    { label: "Clicked", value: 492, color: ACCENT_SOFT },
    { label: "Bounced", value: 54, color: DANGER },
  ],
};

const REPLY_METRICS_BY_PERIOD: Record<DashboardPeriod, MetricRow[]> = {
  "7 days": [
    { label: "Interested", value: 8, color: SUCCESS },
    { label: "Question", value: 5, color: ACCENT },
    { label: "Not interested", value: 4, color: WARNING },
    { label: "Out of office", value: 2, color: NEUTRAL },
  ],
  "30 days": [
    { label: "Interested", value: 24, color: SUCCESS },
    { label: "Question", value: 13, color: ACCENT },
    { label: "Not interested", value: 11, color: WARNING },
    { label: "Out of office", value: 6, color: NEUTRAL },
  ],
  "90 days": [
    { label: "Interested", value: 61, color: SUCCESS },
    { label: "Question", value: 34, color: ACCENT },
    { label: "Not interested", value: 29, color: WARNING },
    { label: "Out of office", value: 14, color: NEUTRAL },
  ],
};

const RECENT_REPLIES: RecentReply[] = [
  {
    company: "Northstar Studio",
    email: "hello@northstarstudio.co",
    preview: "Yes, we have been considering a redesign. Can you send examples?",
    classification: "Interested",
  },
  {
    company: "Bright Labs",
    email: "maria@brightlabs.io",
    preview: "How did you identify the SEO issues on our website?",
    classification: "Question",
  },
  {
    company: "Oak & Stone",
    email: "team@oakandstone.com",
    preview: "Thanks for reaching out, but this is not a priority right now.",
    classification: "Not interested",
  },
];

const RECENT_ANALYSES = [
  { company: "Northstar Studio", domain: "northstarstudio.co", score: 86 },
  { company: "Bright Labs", domain: "brightlabs.io", score: 81 },
  { company: "Oak & Stone", domain: "oakandstone.com", score: 76 },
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

type StoredDashboardScope = {
  ownerUidForReads: string;
  workspaceId: string;
  businessId: string;
  projectId: string;
};

function readStoredDashboardScope(user: User | null): StoredDashboardScope {
  const authenticatedUid = cleanId(user?.uid);

  if (typeof window === "undefined") {
    return {
      ownerUidForReads: authenticatedUid,
      workspaceId: authenticatedUid,
      businessId: authenticatedUid,
      projectId: "",
    };
  }

  const ownerUidForReads =
    cleanId(window.localStorage.getItem("ownerUidForReads")) ||
    cleanId(window.localStorage.getItem("ownerUid")) ||
    cleanId(window.localStorage.getItem("bantico:ownerUid")) ||
    authenticatedUid;

  const workspaceId =
    cleanId(window.localStorage.getItem("workspaceId")) ||
    cleanId(window.localStorage.getItem("selectedWorkspaceId")) ||
    cleanId(window.localStorage.getItem("bantico:selectedWorkspaceId")) ||
    cleanId(window.localStorage.getItem("bantico:workspaceId")) ||
    ownerUidForReads;

  const businessId =
    cleanId(window.localStorage.getItem("businessId")) ||
    workspaceId ||
    ownerUidForReads;

  const projectId =
    cleanId(window.localStorage.getItem("projectIdForReads")) ||
    cleanId(window.localStorage.getItem("projectId")) ||
    cleanId(window.localStorage.getItem("selectedProjectId")) ||
    cleanId(window.localStorage.getItem("currentProjectId")) ||
    cleanId(window.localStorage.getItem("activeProjectId")) ||
    cleanId(window.localStorage.getItem("bantico:selectedProjectId")) ||
    cleanId(
      workspaceId
        ? window.localStorage.getItem(
            `bantico:${workspaceId}:selectedProjectId`,
          )
        : "",
    ) ||
    cleanId(
      ownerUidForReads
        ? window.localStorage.getItem(
            `bantico:${ownerUidForReads}:selectedProjectId`,
          )
        : "",
    );

  return {
    ownerUidForReads,
    workspaceId,
    businessId,
    projectId,
  };
}

function getDisplayName(user: User) {
  const explicitName = user.displayName?.trim();
  if (explicitName) return explicitName.split(/\s+/)[0] || explicitName;

  const emailName = user.email?.split("@")[0]?.trim();
  if (!emailName) return "there";

  return emailName
    .replace(/[._-]+/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function formatNumber(value: number) {
  return new Intl.NumberFormat("en-US").format(value);
}

function DashboardScopeLoader() {
  return (
    <div className="flex h-full min-h-0 w-full items-center justify-center overflow-hidden bg-white">
      <div className="h-6 w-6 animate-spin rounded-full border-2 border-black/10 border-t-[#513EEB]" />
    </div>
  );
}

function DashboardTopbar({ user }: { user: User }) {
  const initials = useMemo(() => {
    const name = user.displayName?.trim();

    if (name) {
      const parts = name.split(/\s+/).filter(Boolean);
      return `${parts[0]?.[0] || ""}${parts[1]?.[0] || ""}`.toUpperCase() || "EB";
    }

    return (user.email?.slice(0, 2) || "EB").toUpperCase();
  }, [user.displayName, user.email]);

  return (
    <header className="flex h-16 min-w-0 shrink-0 items-center gap-3 border-b border-black/[0.08] bg-white px-5 sm:px-6">
      <div className="flex h-9 min-w-0 flex-1 max-w-[140px] items-center gap-2 rounded-[8px] bg-[#F7F7F8] px-3 text-black/35 sm:max-w-[230px]">
        <Search className="h-4 w-4" strokeWidth={1.8} />
        <span className="truncate text-[13px] font-medium">Search</span>
      </div>

      <div className="ml-auto flex shrink-0 items-center gap-1.5 sm:gap-2">
        <button
          type="button"
          className="hidden h-9 items-center rounded-[8px] px-3 text-[13px] font-medium text-black/60 transition hover:bg-black/[0.04] sm:flex"
        >
          Invite
        </button>

        <button
          type="button"
          className="h-9 rounded-[8px] bg-[#513EEB] px-4 text-[13px] font-semibold text-white transition hover:bg-[#4430D6]"
        >
          Upgrade
        </button>

        <button
          type="button"
          className="relative flex h-9 w-9 items-center justify-center rounded-[8px] text-black/55 hover:bg-black/[0.04]"
          aria-label="Notifications"
        >
          <Bell className="h-[18px] w-[18px]" strokeWidth={1.8} />
          <span className="absolute right-[8px] top-[7px] h-1.5 w-1.5 rounded-full bg-[#E73C3C]" />
        </button>

        <div className="ml-1 flex h-9 w-9 items-center justify-center rounded-full bg-[#17181D] text-[11px] font-semibold text-white">
          {initials}
        </div>
      </div>
    </header>
  );
}

function ModeTabs({
  mode,
  onChange,
}: {
  mode: DashboardMode;
  onChange: (mode: DashboardMode) => void;
}) {
  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        onClick={() => onChange("outreach")}
        className={`h-9 rounded-[8px] border px-3 text-[13px] font-medium transition ${
          mode === "outreach"
            ? " bg-[#F3F3F3] text-[#17181D]"
            : "border-black/[0.08] bg-white text-black/55 hover:bg-black/[0.025]"
        }`}
      >
        Outreach
      </button>

      <button
        type="button"
        onClick={() => onChange("analysis")}
        className={`h-9 rounded-[8px] border px-3 text-[13px] font-medium transition ${
          mode === "analysis"
            ? "border-black/[0.10] bg-[#F3F3F3] text-[#17181D]"
            : "border-black/[0.08] bg-white text-black/55 hover:bg-black/[0.025]"
        }`}
      >
        Analysis
      </button>
    </div>
  );
}

function PeriodSelect({
  value,
  onChange,
}: {
  value: DashboardPeriod;
  onChange: (period: DashboardPeriod) => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    function handleOutside(event: MouseEvent) {
      if (!wrapperRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    }

    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }

    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleEscape);

    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, []);

  return (
    <div ref={wrapperRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        className="inline-flex h-9 items-center gap-2 rounded-[8px] border border-black/[0.10] bg-white px-3 text-[12px] font-semibold text-black/65 shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition hover:bg-black/[0.02]"
      >
        <CalendarDays className="h-4 w-4" strokeWidth={1.8} />
        Last {value}
        <ChevronDown className="h-4 w-4" strokeWidth={1.7} />
      </button>

      {open ? (
        <div className="absolute right-0 top-[calc(100%+8px)] z-40 w-[150px] rounded-[10px] border border-black/[0.08] bg-white p-1 shadow-[0_14px_38px_rgba(0,0,0,0.13)]">
          {(["7 days", "30 days", "90 days"] as DashboardPeriod[]).map(
            (period) => (
              <button
                key={period}
                type="button"
                onClick={() => {
                  onChange(period);
                  setOpen(false);
                }}
                className="flex h-9 w-full items-center justify-between rounded-[8px] px-3 text-left text-[12px] font-medium text-[#17181D] transition hover:bg-black/[0.04]"
              >
                {period}
                {period === value ? (
                  <span className="h-1.5 w-1.5 rounded-full bg-[#17181D]" />
                ) : null}
              </button>
            ),
          )}
        </div>
      ) : null}
    </div>
  );
}

function SectionHeading({
  title,
  subtitle,
  action,
}: {
  title: string;
  subtitle: string;
  action?: string;
}) {
  return (
    <div className="mb-5 flex min-w-0 items-start justify-between gap-4">
      <div className="min-w-0">
        <div className="text-[15px] font-semibold tracking-[-0.02em] text-[#17181D]">
          {title}
        </div>
        <div className="mt-1 text-[12px] font-medium text-black/42">
          {subtitle}
        </div>
      </div>

      {action ? (
        <button
          type="button"
          className="shrink-0 whitespace-nowrap text-[12px] font-semibold text-black/55 transition hover:text-[#17181D]"
        >
          {action}
        </button>
      ) : null}
    </div>
  );
}

function ProgressStack({ values }: { values: MetricRow[] }) {
  const total = values.reduce((sum, item) => sum + item.value, 0) || 1;

  return (
    <div className="flex h-11 overflow-hidden rounded-[10px] bg-[#F4F4F5]">
      {values.map((item) => (
        <div
          key={item.label}
          style={{
            width: `${(item.value / total) * 100}%`,
            backgroundColor: item.color,
          }}
        />
      ))}
    </div>
  );
}

function MetricList({ rows }: { rows: MetricRow[] }) {
  return (
    <div className="mt-5">
      {rows.map((row) => (
        <div
          key={row.label}
          className="flex min-h-[48px] items-center border-b border-black/[0.08] last:border-b-0"
        >
          <span
            className="mr-3 h-2.5 w-2.5 rounded-full"
            style={{ backgroundColor: row.color }}
          />
          <span className="min-w-0 truncate text-[13px] font-medium text-black/55">
            {row.label}
          </span>
          <span className="ml-3 shrink-0 whitespace-nowrap text-[13px] font-semibold text-[#17181D]">
            {formatNumber(row.value)}
          </span>
        </div>
      ))}
    </div>
  );
}

function ReplyStatusBadge({
  status,
}: {
  status: RecentReply["classification"];
}) {
  const styles =
    status === "Interested"
      ? "bg-[#EAF8EC] text-[#238A2E]"
      : status === "Question"
        ? "bg-[#F0EEFF] text-[#513EEB]"
        : "bg-[#FFF4E5] text-[#C56A00]";

  return (
    <span className={`shrink-0 whitespace-nowrap rounded-[6px] px-2 py-1 text-[10px] font-semibold ${styles}`}>
      {status}
    </span>
  );
}

function RecentRepliesPanel() {
  return (
    <section>
      <SectionHeading
        title="Recent replies"
        subtitle="AI-classified campaign responses"
        action="View all"
      />

      <div className="space-y-1">
        {RECENT_REPLIES.map((reply) => (
          <button
            key={reply.email}
            type="button"
            className="w-full rounded-[9px] px-3 py-3 text-left transition hover:bg-black/[0.025]"
          >
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[9px] bg-[#F5F5F5] text-black/45">
                <MessageSquareText className="h-4 w-4" strokeWidth={1.8} />
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <div className="min-w-0 flex-1 truncate text-[12px] font-semibold text-[#17181D]">
                    {reply.company}
                  </div>
                  <ReplyStatusBadge status={reply.classification} />
                </div>

                <div className="mt-0.5 truncate text-[10px] font-medium text-black/38">
                  {reply.email}
                </div>

                <div className="mt-1.5 line-clamp-1 text-[11px] font-medium text-black/48">
                  {reply.preview}
                </div>
              </div>
            </div>
          </button>
        ))}
      </div>
    </section>
  );
}

function RecentAnalysesPanel() {
  return (
    <section>
      <SectionHeading
        title="Recent analyses"
        subtitle="Potential clients reviewed"
        action="View all"
      />

      <div className="space-y-1">
        {RECENT_ANALYSES.map((item) => (
          <button
            key={item.domain}
            type="button"
            className="flex w-full items-center rounded-[9px] px-3 py-3 text-left transition hover:bg-black/[0.025]"
          >
            <div className="flex h-9 w-9 items-center justify-center rounded-[9px] bg-[#F5F5F5] text-black/45">
              <Globe2 className="h-4 w-4" strokeWidth={1.8} />
            </div>

            <div className="ml-3 min-w-0 flex-1">
              <div className="truncate text-[12px] font-semibold text-[#17181D]">
                {item.company}
              </div>
              <div className="mt-0.5 truncate text-[10px] font-medium text-black/38">
                {item.domain}
              </div>
            </div>

            <div className="ml-auto rounded-[6px] bg-[#EAF8EC] px-2 py-1 text-[11px] font-semibold text-[#238A2E]">
              {item.score}
            </div>
          </button>
        ))}
      </div>
    </section>
  );
}

function EmailSetupPanel() {
  const rows = [
    {
      label: "Connected mailboxes",
      value: "2",
      helper: "Ready to send",
      Icon: Mail,
      color: SUCCESS,
    },
    {
      label: "Email warmup",
      value: "2 active",
      helper: "Sender reputation protected",
      Icon: Flame,
      color: ACCENT,
    },
    {
      label: "Email verification",
      value: "91% good",
      helper: "11 verified · 1 risky · 0 bad",
      Icon: ShieldCheck,
      color: SUCCESS,
    },
  ];

  return (
    <section>
      <SectionHeading
        title="Email setup"
        subtitle="Deliverability and sending health"
        action="Manage"
      />

      <div>
        {rows.map(({ label, value, helper, Icon, color }) => (
          <button
            key={label}
            type="button"
            className="flex min-h-[64px] w-full items-center border-b border-black/[0.08] text-left last:border-b-0"
          >
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[9px] bg-[#F5F5F5] text-black/45">
              <Icon className="h-4 w-4" strokeWidth={1.8} />
            </div>

            <div className="ml-3 min-w-0 flex-1">
              <div className="text-[12px] font-semibold text-[#17181D]">
                {label}
              </div>
              <div className="mt-0.5 truncate text-[10px] font-medium text-black/38">
                {helper}
              </div>
            </div>

            <div
              className="ml-4 shrink-0 whitespace-nowrap text-[12px] font-semibold"
              style={{ color }}
            >
              {value}
            </div>
          </button>
        ))}
      </div>
    </section>
  );
}

function ReplyPerformancePanel({ period }: { period: DashboardPeriod }) {
  const summary = SUMMARY_BY_PERIOD[period];
  const replyRate =
    summary.emailsSent > 0
      ? Math.round((summary.interestedReplies / summary.emailsSent) * 100)
      : 0;
  const openRate =
    period === "7 days" ? 66 : period === "30 days" ? 73 : 64;
  const uniqueClicks = period === "7 days" ? 31 : period === "30 days" ? 164 : 492;
  const bounced = period === "7 days" ? 3 : period === "30 days" ? 19 : 54;

  const radius = 64;
  const circumference = 2 * Math.PI * radius;
  const progress = (replyRate / 100) * circumference;

  return (
    <section>
      <SectionHeading title="Outreach performance" subtitle={`Last ${period}`} />

      <div className="flex min-w-0 flex-col items-start gap-4 sm:flex-row sm:items-center sm:gap-6">
        <div className="relative h-[170px] w-[170px] shrink-0">
          <svg viewBox="0 0 170 170" className="h-full w-full -rotate-90">
            <circle
              cx="85"
              cy="85"
              r={radius}
              fill="none"
              stroke="#E6E7E9"
              strokeWidth="18"
            />
            <circle
              cx="85"
              cy="85"
              r={radius}
              fill="none"
              stroke={ACCENT}
              strokeWidth="18"
              strokeLinecap="round"
              strokeDasharray={`${progress} ${circumference - progress}`}
            />
          </svg>

          <div className="absolute inset-0 flex flex-col items-center justify-center">
            <div className="text-[36px] font-semibold tracking-[-0.05em] text-[#17181D]">
              {replyRate}
              <span className="ml-0.5 text-[17px]">%</span>
            </div>
            <div className="mt-1 text-[10px] font-medium text-black/38">
              interested rate
            </div>
          </div>
        </div>

        <div className="min-w-0 flex-1">
          {[
            ["Open rate", `${openRate}%`, Zap, SUCCESS],
            ["Unique clicks", formatNumber(uniqueClicks), MousePointerClick, ACCENT],
            ["Bounced", formatNumber(bounced), Sparkles, DANGER],
          ].map(([label, value, Icon, color]) => {
            const MetricIcon = Icon as typeof Zap;

            return (
              <div
                key={String(label)}
                className="flex min-h-[48px] items-center border-b border-black/[0.08] last:border-b-0"
              >
                <MetricIcon
                  className="mr-3 h-4 w-4"
                  strokeWidth={1.8}
                  style={{ color: String(color) }}
                />
                <span className="text-[12px] font-medium text-black/55">
                  {String(label)}
                </span>
                <span className="ml-auto text-[12px] font-semibold text-[#17181D]">
                  {String(value)}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

function AiOverviewDashboard({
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
  const [mode, setMode] = useState<DashboardMode>("outreach");
  const [period, setPeriod] = useState<DashboardPeriod>("30 days");

  const summary = SUMMARY_BY_PERIOD[period];
  const summaryDeltas = SUMMARY_DELTAS_BY_PERIOD[period];
  const campaignMetrics = CAMPAIGN_METRICS_BY_PERIOD[period];
  const replyMetrics = REPLY_METRICS_BY_PERIOD[period];

  const topStats = useMemo<DashboardTopStat[]>(
    () => [
      {
        label: "Emails sent",
        value: formatNumber(summary.emailsSent),
        inlineMeta: "Total emails",
        delta: summaryDeltas.emailsSent,
      },
      {
        label: "Interested replies",
        value: formatNumber(summary.interestedReplies),
        inlineMeta: "High intent",
        delta: summaryDeltas.interestedReplies,
      },
      {
        label: "Running campaigns",
        value: formatNumber(summary.runningCampaigns),
        inlineMeta: "Active",
        delta: summaryDeltas.runningCampaigns,
      },
      {
        label: "Sites analyzed",
        value: formatNumber(summary.sitesAnalyzed),
        inlineMeta: "Total analyzed",
        delta: summaryDeltas.sitesAnalyzed,
      },
    ],
    [summary, summaryDeltas],
  );

  const primarySeries =
    mode === "outreach"
      ? OUTREACH_SENT_BY_PERIOD[period]
      : ANALYSIS_SITES_BY_PERIOD[period];

  const secondarySeries =
    mode === "outreach"
      ? OUTREACH_OPENED_BY_PERIOD[period]
      : ANALYSIS_STRONG_BY_PERIOD[period];

  const primaryLabel = mode === "outreach" ? "Sent" : "Sites analyzed";
  const secondaryLabel = mode === "outreach" ? "Opened" : "Strong opportunities";

  const chartBucketConfig = useMemo(() => {
    const count = Math.max(1, primarySeries.length);
    const totalDays = period === "7 days" ? 7 : period === "30 days" ? 30 : 90;
    const end = new Date();
    end.setHours(23, 59, 59, 999);

    const start = new Date(end);
    start.setDate(start.getDate() - totalDays + 1);
    start.setHours(0, 0, 0, 0);

    const bucketDuration = (end.getTime() - start.getTime() + 1) / count;
    const bucketStart = (index: number) =>
      new Date(start.getTime() + bucketDuration * index);
    const bucketEnd = (index: number) =>
      new Date(start.getTime() + bucketDuration * (index + 1));
    const labelFor = (index: number) =>
      bucketStart(index).toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
      });

    const pillIndices = Array.from(
      new Set([
        0,
        Math.round((count - 1) * 0.25),
        Math.round((count - 1) * 0.5),
        Math.round((count - 1) * 0.75),
        count - 1,
      ]),
    );

    return {
      count,
      bucketStart,
      bucketEnd,
      labelFor,
      pillIndices,
    };
  }, [primarySeries.length, period]);

  const chartBucketLabels = useMemo(
    () =>
      Array.from({ length: chartBucketConfig.count }, (_, index) =>
        chartBucketConfig.labelFor(index),
      ),
    [chartBucketConfig],
  );

  const chartYMax = useMemo(() => {
    const maxValue = Math.max(...primarySeries, ...secondarySeries, 1);
    return Math.ceil(maxValue * 1.18);
  }, [primarySeries, secondarySeries]);

  const emptyBucketNumbers = useMemo(
    () => Array.from({ length: chartBucketConfig.count }, () => 0),
    [chartBucketConfig.count],
  );

  const emptySourceBuckets = useMemo(
    () => Array.from({ length: chartBucketConfig.count }, () => null),
    [chartBucketConfig.count],
  );

  return (
    <div className="flex h-full min-h-0 w-full max-w-full overflow-hidden bg-white text-[#17181D]">
      <div className="flex min-w-0 flex-1 flex-col">
        <DashboardTopbar user={user} />

        <div data-page-scroll className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto">
          <main className="min-w-0 w-full max-w-full px-5 pt-5 sm:px-8 lg:px-10">
            <section className="min-w-0">
              <h1 className="text-[32px] font-semibold tracking-[-0.045em] text-[#17181D]">
                Dashboard
              </h1>

              <p className="mt-2 text-[16px] font-medium tracking-[-0.015em] text-black/52">
                Welcome back, {getDisplayName(user)}. Find businesses that need your
                help, run outreach, and track every reply.
              </p>

              <div className="mt-7 flex flex-wrap items-center justify-between gap-4">
                <ModeTabs mode={mode} onChange={setMode} />
                <PeriodSelect value={period} onChange={setPeriod} />
              </div>

              <div className="mt-6 border-t border-black/[0.09]" />

              <div className="mt-12 min-w-0 w-full max-w-[650px] overflow-hidden">
                <TopStats
                  embedded
                  timeline={period}
                  stats={topStats}
                  ownerUidForReads={ownerUidForReads}
                  workspaceId={workspaceId}
                  businessId={businessId}
                  projectId={projectId}
                />
              </div>

              <div className="mt-7 -mx-5 w-[calc(100%+2.5rem)] max-w-none overflow-hidden sm:-mx-8 sm:w-[calc(100%+4rem)] lg:-mx-10 lg:w-[calc(100%+5rem)]">
                <VisitorsChartView
                  height={400}
                  bucketConfig={chartBucketConfig}
                  seriesGray={secondarySeries}
                  seriesPurple={primarySeries}
                  peopleByBucket={primarySeries}
                  viewsByBucket={secondarySeries}
                  bucketLabels={chartBucketLabels}
                  buyersByBucket={emptyBucketNumbers}
                  topSourceByBucket={emptySourceBuckets}
                  periodLabel={period}
                  yMin={0}
                  yMax={chartYMax}
                  legendItems={[
                    { label: primaryLabel, color: ACCENT },
                    { label: secondaryLabel, color: '#ccc' },
                  ]}
                  ownerUidForReads={ownerUidForReads}
                  workspaceId={workspaceId}
                  businessId={businessId}
                  projectId={projectId}
                />
              </div>
            </section>

            <div className="mt-10 border-t border-black/[0.09]" />

            <section className="grid min-w-0 gap-12 py-12 md:grid-cols-2 xl:grid-cols-3 xl:gap-14 [&>*]:min-w-0">
              <RecentRepliesPanel />

              <div>
                <SectionHeading
                  title="Send performance"
                  subtitle={`All campaigns · Last ${period}`}
                  action="View all"
                />
                <ProgressStack values={campaignMetrics} />
                <MetricList rows={campaignMetrics} />
              </div>

              <div>
                <SectionHeading
                  title="Reply classification"
                  subtitle={`AI-classified · Last ${period}`}
                />
                <ProgressStack values={replyMetrics} />
                <MetricList rows={replyMetrics} />
              </div>
            </section>

            <div className="border-t border-black/[0.09]" />

            <section className="grid min-w-0 gap-12 py-12 md:grid-cols-2 xl:grid-cols-3 xl:gap-14 [&>*]:min-w-0">
              <RecentAnalysesPanel />
              <EmailSetupPanel />
              <ReplyPerformancePanel period={period} />
            </section>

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
    </div>
  );
}

function DashboardClientContent() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [storedScope, setStoredScope] = useState<StoredDashboardScope>({
    ownerUidForReads: "",
    workspaceId: "",
    businessId: "",
    projectId: "",
  });

  useEffect(() => {
    const auth = getAuth(app);

    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setStoredScope(readStoredDashboardScope(nextUser));
      setAuthReady(true);
    });

    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (!authReady) return;

    const refreshStoredScope = () => {
      setStoredScope(readStoredDashboardScope(user));
    };

    refreshStoredScope();

    window.addEventListener("storage", refreshStoredScope);
    window.addEventListener("bantico:project-changed", refreshStoredScope);
    window.addEventListener(
      "bantico:selected-project-change",
      refreshStoredScope,
    );
    window.addEventListener(
      "bantico:selectedProjectChanged",
      refreshStoredScope,
    );

    return () => {
      window.removeEventListener("storage", refreshStoredScope);
      window.removeEventListener("bantico:project-changed", refreshStoredScope);
      window.removeEventListener(
        "bantico:selected-project-change",
        refreshStoredScope,
      );
      window.removeEventListener(
        "bantico:selectedProjectChanged",
        refreshStoredScope,
      );
    };
  }, [authReady, user]);

  if (!authReady) return <DashboardScopeLoader />;
  if (!user) return <DashboardScopeLoader />;

  const ownerUidForReads =
    storedScope.ownerUidForReads || cleanId(user.uid);
  const currentWorkspaceId =
    storedScope.workspaceId || ownerUidForReads;
  const businessId =
    storedScope.businessId || currentWorkspaceId || ownerUidForReads;
  const currentProjectId = storedScope.projectId;

  const pageReady = Boolean(
    ownerUidForReads &&
      currentWorkspaceId &&
      businessId &&
      currentProjectId,
  );

  return (
    <section
      className="relative h-full min-h-0 bg-white"
      data-workspace-id={currentWorkspaceId}
      data-business-id={businessId}
      data-owner-uid-for-reads={ownerUidForReads}
      data-project-id={currentProjectId}
      data-project-id-for-reads={currentProjectId}
    >
      {pageReady ? (
        <AiOverviewDashboard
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
    <Suspense fallback={null}>
      <DashboardClientContent />
    </Suspense>
  );
}