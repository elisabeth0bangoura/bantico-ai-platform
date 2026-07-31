"use client";

import React, {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { createPortal } from "react-dom";
import {
  ArrowDown,
  ArrowUp,
  BriefcaseBusiness,
  Building2,
  CalendarDays,
  Check,
  ChevronDown,
  CircleDot,
  ExternalLink,
  Filter,
  Mail,
  MessageSquareText,
  Layers3,
  Plus,
  Search,
  SlidersHorizontal,
  Table2,
  Upload,
  UserRound,
  UsersRound,
  X,
} from "lucide-react";

type SocialPlatform =
  | "Instagram"
  | "WhatsApp"
  | "Facebook"
  | "LinkedIn"
  | "Discord"
  | "Telegram"
  | "X"
  | "Reddit";

type RelationshipType =
  | "Follower"
  | "Prospect"
  | "Customer"
  | "Repeat customer"
  | "Creator"
  | "Partner"
  | "VIP"
  | "Community member";

type ContactStage =
  | "New"
  | "Contacted"
  | "Replied"
  | "Interested"
  | "Follow up later"
  | "Qualified"
  | "Customer"
  | "Not fit";

type SocialContact = {
  id: string;
  socialHandle: string;
  primaryPlatform: SocialPlatform;
  name: string;
  company: string;
  role: string;
  email: string;
  relationshipType: RelationshipType;
  stage: ContactStage;
  lastInteraction: string;
  lastInteractionMs: number;
  lastConversation: string;
  profileUrl: string;
};

type ColumnKey =
  | "socialHandle"
  | "platform"
  | "name"
  | "company"
  | "role"
  | "email"
  | "relationshipType"
  | "stage"
  | "lastInteraction"
  | "lastConversation"
  | "profile";

type ColumnDefinition = {
  key: ColumnKey;
  label: string;
  width: number;
};

type TextFooterOperation =
  | "countEmpty"
  | "countFilled"
  | "percentEmpty"
  | "percentFilled";

type TimeFooterOperation = "earliest" | "latest";

type FooterOperation =
  | TextFooterOperation
  | TimeFooterOperation;

type FooterOperationMenu = {
  columnKey: ColumnKey;
  top: number;
  left: number;
} | null;

type ResizeState = {
  columnKey: ColumnKey;
  startX: number;
  startWidth: number;
} | null;

const NOW = Date.now();
const HOUR = 3_600_000;
const DAY = 86_400_000;

const INITIAL_CONTACTS: SocialContact[] = [
  {
    id: "social-1",
    socialHandle: "@mayamakes",
    primaryPlatform: "Instagram",
    name: "Maya Collins",
    company: "Maya Studio",
    role: "Founder",
    email: "maya@mayastudio.co",
    relationshipType: "Prospect",
    stage: "Interested",
    lastInteraction: "1h ago",
    lastInteractionMs: NOW - HOUR,
    lastConversation:
      "Asked about wholesale pricing after commenting on the new collection.",
    profileUrl: "https://www.instagram.com/",
  },
  {
    id: "social-2",
    socialHandle: "+49 151 234567",
    primaryPlatform: "WhatsApp",
    name: "Daniel Weber",
    company: "Nordlicht Home",
    role: "Store owner",
    email: "daniel@nordlichthome.de",
    relationshipType: "Customer",
    stage: "Follow up later",
    lastInteraction: "2h ago",
    lastInteractionMs: NOW - 2 * HOUR,
    lastConversation:
      "Asked to confirm delivery timing for a bulk order.",
    profileUrl: "https://www.whatsapp.com/",
  },
  {
    id: "social-3",
    socialHandle: "sofia-martinez",
    primaryPlatform: "LinkedIn",
    name: "Sofia Martinez",
    company: "Luma Commerce",
    role: "Partnerships lead",
    email: "sofia@lumacommerce.com",
    relationshipType: "Partner",
    stage: "Replied",
    lastInteraction: "5h ago",
    lastInteractionMs: NOW - 5 * HOUR,
    lastConversation:
      "Interested in discussing a creator campaign partnership.",
    profileUrl: "https://www.linkedin.com/",
  },
  {
    id: "social-4",
    socialHandle: "noah.b",
    primaryPlatform: "Discord",
    name: "Noah Brooks",
    company: "Northstar Community",
    role: "Community manager",
    email: "",
    relationshipType: "Creator",
    stage: "Interested",
    lastInteraction: "8h ago",
    lastInteractionMs: NOW - 8 * HOUR,
    lastConversation:
      "Requested details about a creator collaboration after launch.",
    profileUrl: "https://discord.com/",
  },
  {
    id: "social-5",
    socialHandle: "@amelia.ross",
    primaryPlatform: "Instagram",
    name: "Amelia Ross",
    company: "",
    role: "",
    email: "",
    relationshipType: "Follower",
    stage: "New",
    lastInteraction: "1d ago",
    lastInteractionMs: NOW - DAY,
    lastConversation:
      "Asked whether the green version is still available and ships to Germany.",
    profileUrl: "https://www.instagram.com/",
  },
  {
    id: "social-6",
    socialHandle: "@jordanlee",
    primaryPlatform: "X",
    name: "Jordan Lee",
    company: "Jordan Creative",
    role: "Creator",
    email: "hello@jordancreative.co",
    relationshipType: "Creator",
    stage: "Qualified",
    lastInteraction: "1d ago",
    lastInteractionMs: NOW - 1.3 * DAY,
    lastConversation:
      "Mentioned the brand in a recommendation thread and asked about affiliates.",
    profileUrl: "https://x.com/",
  },
  {
    id: "social-7",
    socialHandle: "priya-shah",
    primaryPlatform: "Facebook",
    name: "Priya Shah",
    company: "",
    role: "",
    email: "priya@example.com",
    relationshipType: "Repeat customer",
    stage: "Customer",
    lastInteraction: "2d ago",
    lastInteractionMs: NOW - 2 * DAY,
    lastConversation:
      "Asked to reorder the same bundle from her previous purchase.",
    profileUrl: "https://www.facebook.com/",
  },
  {
    id: "social-8",
    socialHandle: "@growthgarden",
    primaryPlatform: "Instagram",
    name: "Nadia Bell",
    company: "Growth Garden",
    role: "Agency director",
    email: "nadia@growthgarden.agency",
    relationshipType: "Partner",
    stage: "Customer",
    lastInteraction: "3d ago",
    lastInteractionMs: NOW - 3 * DAY,
    lastConversation:
      "Ready to onboard the team and connect their social accounts.",
    profileUrl: "https://www.instagram.com/",
  },
];

const COLUMNS: ColumnDefinition[] = [
  { key: "socialHandle", label: "Social handle", width: 220 },
  { key: "platform", label: "Platform", width: 150 },
  { key: "name", label: "Name", width: 180 },
  { key: "company", label: "Company", width: 210 },
  { key: "role", label: "Role", width: 190 },
  { key: "email", label: "Email", width: 245 },
  { key: "relationshipType", label: "Relationship type", width: 185 },
  { key: "stage", label: "Relationship stage", width: 175 },
  { key: "lastInteraction", label: "Last interaction", width: 165 },
  { key: "lastConversation", label: "Last conversation", width: 330 },
  { key: "profile", label: "Social profile", width: 155 },
];

const STAGES: Array<"All" | ContactStage> = [
  "All",
  "New",
  "Contacted",
  "Replied",
  "Interested",
  "Follow up later",
  "Qualified",
  "Customer",
  "Not fit",
];

const DEFAULT_VISIBLE_COLUMNS: ColumnKey[] = COLUMNS.map(
  (column) => column.key,
);

const DEFAULT_COLUMN_WIDTHS = COLUMNS.reduce(
  (widths, column) => {
    widths[column.key] = column.width;
    return widths;
  },
  {} as Record<ColumnKey, number>,
);

const PLATFORM_DOMAINS: Record<SocialPlatform, string> = {
  Instagram: "instagram.com",
  WhatsApp: "whatsapp.com",
  Facebook: "facebook.com",
  LinkedIn: "linkedin.com",
  Discord: "discord.com",
  Telegram: "telegram.org",
  X: "x.com",
  Reddit: "reddit.com",
};

function PlatformLogo({
  platform,
  size = 18,
}: {
  platform: SocialPlatform;
  size?: number;
}) {
  const domain = PLATFORM_DOMAINS[platform];

  return (
    <div
      className="flex shrink-0 items-center border  justify-center overflow-hidden"
      style={{
        width: size,
        height: size,
        borderRadius: "30%",
      }}
    >
      <img
        src={`https://cdn.brandfetch.io/domain/${domain}/w/${size * 2}/h/${size * 2}?c=1idHhyM4UatCQKFblcg`}
        alt={`${platform} logo`}
        width={size}
        height={size}
        loading="lazy"
        className="block h-full w-full object-cover"
        onError={(event) => {
          event.currentTarget.style.display = "none";
        }}
      />
    </div>
  );
}

function InitialAvatar({
  socialHandle,
  name,
}: {
  socialHandle: string;
  name: string;
}) {
  const source = name || socialHandle.replace(/^@/i, "");
  const initials = source
    .split(/[\s_-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join("");

  return (
    <span className="flex h-[20px] w-[20px] shrink-0 items-center justify-center rounded-full bg-[#d7d7d7] text-[8px] font-semibold text-white">
      {initials || "S"}
    </span>
  );
}

function StagePill({ stage }: { stage: ContactStage }) {
  const styles: Record<ContactStage, string> = {
    New: "bg-[#f1f1f1] text-[#666666]",
    Contacted: "bg-[#eaf1ff] text-[#4f6fae]",
    Replied: "bg-[#e4f4f5] text-[#267780]",
    Interested: "bg-[#e9f6ed] text-[#3f7c52]",
    "Follow up later": "bg-[#fff2dd] text-[#9b650b]",
    Qualified: "bg-[#efe8ff] text-[#7551a7]",
    Customer: "bg-[#e9f6ed] text-[#337248]",
    "Not fit": "bg-[#ffe9eb] text-[#aa4a51]",
  };

  return (
    <span
      className={[
        "inline-flex h-[21px] max-w-full items-center rounded-[5px] px-2 text-[11px] font-medium",
        styles[stage],
      ].join(" ")}
    >
      <span className="truncate">{stage}</span>
    </span>
  );
}

function SmallButton({
  children,
  active = false,
  ariaLabel,
  onClick,
}: {
  children: React.ReactNode;
  active?: boolean;
  ariaLabel?: string;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={ariaLabel}
      onClick={onClick}
      className={[
        "inline-flex h-[28px] items-center justify-center gap-1.5 rounded-[6px] border px-2 text-[12px] font-medium text-[#4b4b4b] transition-colors",
        active
          ? "border-[#cfcfcf] bg-[#f3f3f3]"
          : "border-[#e3e3e3] bg-white hover:bg-[#f8f8f8]",
      ].join(" ")}
    >
      {children}
    </button>
  );
}

function HeaderIcon({ column }: { column: ColumnKey }) {
  const common = {
    className: "h-[14px] w-[14px] shrink-0 text-[#919191]",
    strokeWidth: 1.7,
  };

  switch (column) {
    case "socialHandle":
    case "name":
      return <UserRound {...common} />;
    case "platform":
      return <Layers3 {...common} />;
    case "company":
      return <Building2 {...common} />;
    case "role":
      return <BriefcaseBusiness {...common} />;
    case "email":
      return <Mail {...common} />;
    case "relationshipType":
      return <UsersRound {...common} />;
    case "stage":
      return <CircleDot {...common} />;
    case "lastInteraction":
      return <CalendarDays {...common} />;
    case "lastConversation":
      return <MessageSquareText {...common} />;
    case "profile":
      return <ExternalLink {...common} />;
  }
}

function CreateContactModal({
  open,
  onClose,
  onCreate,
}: {
  open: boolean;
  onClose: () => void;
  onCreate: (contact: SocialContact) => void;
}) {
  const [socialHandle, setSocialHandle] = useState("");
  const [primaryPlatform, setPrimaryPlatform] = useState<SocialPlatform>("Instagram");
  const [relationshipType, setRelationshipType] = useState<RelationshipType>("Follower");
  const [name, setName] = useState("");

  useEffect(() => {
    if (!open) {
      setSocialHandle("");
      setPrimaryPlatform("Instagram");
      setRelationshipType("Follower");
      setName("");
    }
  }, [open]);

  if (!open) return null;

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const cleanHandle = socialHandle.trim();

    if (!cleanHandle) return;

    onCreate({
      id: `social-${Date.now()}`,
      socialHandle: cleanHandle,
      primaryPlatform,
      name: name.trim(),
      company: "",
      role: "",
      email: "",
      relationshipType,
      stage: "New",
      lastInteraction: "Just now",
      lastInteractionMs: Date.now(),
      lastConversation: "New social relationship added manually.",
      profileUrl: "#",
    });

    onClose();
  }

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/20 px-4 backdrop-blur-[1px]">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-[420px] rounded-[12px] border border-black/[0.09] bg-white p-4 shadow-[0_20px_60px_rgba(0,0,0,0.18)]"
      >
        <div className="mb-4 flex items-start justify-between gap-4">
          <div>
            <h2 className="text-[15px] font-semibold text-[#252525]">
              Create social relationship
            </h2>
            <p className="mt-0.5 text-[12px] text-[#888888]">
              Add a follower, prospect, customer, creator, partner, or community member.
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-7 w-7 items-center justify-center rounded-[6px] text-[#777777] hover:bg-[#f4f4f4]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <label className="mb-1 block text-[12px] font-medium text-[#565656]">
          Social handle
        </label>
        <input
          autoFocus
          required
          value={socialHandle}
          onChange={(event) => setSocialHandle(event.target.value)}
          placeholder="@handle, phone number, or username"
          className="mb-3 h-9 w-full rounded-[7px] border border-[#dddddd] bg-white px-3 text-[13px] text-[#282828] outline-none placeholder:text-[#aaaaaa] focus:border-[#a9a9a9]"
        />

        <label className="mb-1 block text-[12px] font-medium text-[#565656]">
          Name
        </label>
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="Optional"
          className="mb-3 h-9 w-full rounded-[7px] border border-[#dddddd] bg-white px-3 text-[13px] text-[#282828] outline-none placeholder:text-[#aaaaaa] focus:border-[#a9a9a9]"
        />

        <label className="mb-1 block text-[12px] font-medium text-[#565656]">
          Primary platform
        </label>
        <select
          value={primaryPlatform}
          onChange={(event) =>
            setPrimaryPlatform(event.target.value as SocialPlatform)
          }
          className="mb-3 h-9 w-full rounded-[7px] border border-[#dddddd] bg-white px-3 text-[13px] text-[#282828] outline-none focus:border-[#a9a9a9]"
        >
          {Object.keys(PLATFORM_DOMAINS).map((platform) => (
            <option key={platform} value={platform}>
              {platform}
            </option>
          ))}
        </select>

        <label className="mb-1 block text-[12px] font-medium text-[#565656]">
          Relationship type
        </label>
        <select
          value={relationshipType}
          onChange={(event) =>
            setRelationshipType(event.target.value as RelationshipType)
          }
          className="h-9 w-full rounded-[7px] border border-[#dddddd] bg-white px-3 text-[13px] text-[#282828] outline-none focus:border-[#a9a9a9]"
        >
          {[
            "Follower",
            "Prospect",
            "Customer",
            "Repeat customer",
            "Creator",
            "Partner",
            "VIP",
            "Community member",
          ].map((type) => (
            <option key={type} value={type}>
              {type}
            </option>
          ))}
        </select>

        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="h-8 rounded-[6px] border border-[#dedede] bg-white px-3 text-[12px] font-medium text-[#555555] hover:bg-[#f8f8f8]"
          >
            Cancel
          </button>

          <button
            type="submit"
            className="h-8 rounded-[6px] bg-[#292929] px-3 text-[12px] font-medium text-white hover:bg-black"
          >
            Create relationship
          </button>
        </div>
      </form>
    </div>
  );
}


function CreateViewModal({
  open,
  onClose,
  onCreate,
}: {
  open: boolean;
  onClose: () => void;
  onCreate: (name: string) => void;
}) {
  const [name, setName] = useState("");

  useEffect(() => {
    if (!open) {
      setName("");
    }
  }, [open]);

  if (!open) return null;

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const cleanName = name.trim();
    if (!cleanName) return;

    onCreate(cleanName);
    onClose();
  }

  return (
    <div
      className="fixed inset-0 z-[220] flex items-center justify-center bg-black/15 px-4 backdrop-blur-[1px]"
      onMouseDown={(event) => {
        if (event.currentTarget === event.target) {
          onClose();
        }
      }}
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-[480px] rounded-[10px] border border-black/[0.09] bg-white p-[10px] shadow-[0_16px_44px_rgba(0,0,0,0.15)]"
      >
        <div className="flex items-center justify-between px-1 pb-2">
          <h2 className="text-[13px] font-medium text-[#303030]">
            Create a view for contacts
          </h2>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-7 w-7 items-center justify-center rounded-[6px] text-[#777777] hover:bg-[#f4f4f4]"
          >
            <X className="h-[15px] w-[15px]" />
          </button>
        </div>

        <label className="mb-1 block px-1 text-[11px] text-[#777777]">
          Name
        </label>

        <input
          autoFocus
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="Enter name here"
          className="h-[34px] w-full rounded-[6px] border border-[#a9cbff] bg-white px-2 text-[12px] text-[#333333] outline-none ring-1 ring-[#dceaff] placeholder:text-[#aaaaaa]"
        />

        <div className="mt-3 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="h-8 rounded-[6px] px-3 text-[12px] font-medium text-[#444444] hover:bg-[#f5f5f5]"
          >
            Cancel
          </button>

          <button
            type="submit"
            disabled={!name.trim()}
            className="h-8 rounded-[6px] border border-[#dddddd] bg-white px-3 text-[12px] font-medium text-[#444444] shadow-[0_1px_2px_rgba(0,0,0,0.04)] hover:bg-[#f7f7f7] disabled:cursor-not-allowed disabled:text-[#bbbbbb]"
          >
            Create
          </button>
        </div>
      </form>
    </div>
  );
}

function getColumnValue(
  contact: SocialContact,
  columnKey: ColumnKey,
) {
  switch (columnKey) {
    case "socialHandle":
      return contact.socialHandle;
    case "platform":
      return contact.primaryPlatform;
    case "name":
      return contact.name;
    case "company":
      return contact.company;
    case "role":
      return contact.role;
    case "email":
      return contact.email;
    case "relationshipType":
      return contact.relationshipType;
    case "stage":
      return contact.stage;
    case "lastInteraction":
      return contact.lastInteraction;
    case "lastConversation":
      return contact.lastConversation;
    case "profile":
      return contact.profileUrl;
  }
}

function getOperationLabel(operation: FooterOperation) {
  const labels: Record<FooterOperation, string> = {
    countEmpty: "Count empty",
    countFilled: "Count filled",
    percentEmpty: "Percent empty",
    percentFilled: "Percent filled",
    earliest: "Earliest interaction",
    latest: "Latest interaction",
  };

  return labels[operation];
}

function csvEscape(value: string) {
  return `"${value.replace(/"/g, '""')}"`;
}

function parseCsvLine(line: string) {
  const values: string[] = [];
  let current = "";
  let quoted = false;

  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    const next = line[index + 1];

    if (character === '"' && quoted && next === '"') {
      current += '"';
      index += 1;
    } else if (character === '"') {
      quoted = !quoted;
    } else if (character === "," && !quoted) {
      values.push(current.trim());
      current = "";
    } else {
      current += character;
    }
  }

  values.push(current.trim());
  return values;
}

export default function ContactList() {
  const [contacts, setContacts] = useState<SocialContact[]>(
    INITIAL_CONTACTS,
  );
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [selectedStage, setSelectedStage] = useState<
    "All" | ContactStage
  >("All");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [visibleColumns, setVisibleColumns] = useState<ColumnKey[]>(
    DEFAULT_VISIBLE_COLUMNS,
  );
  const [sortDirection, setSortDirection] = useState<"desc" | "asc">(
    "desc",
  );
  const [filterOpen, setFilterOpen] = useState(false);
  const [displayOpen, setDisplayOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [viewModalOpen, setViewModalOpen] = useState(false);
  const [activeView, setActiveView] = useState("All relationships");
  const [footerOperations, setFooterOperations] = useState<
    Partial<Record<ColumnKey, FooterOperation>>
  >({});
  const [footerOperationMenu, setFooterOperationMenu] =
    useState<FooterOperationMenu>(null);
  const [columnWidths, setColumnWidths] = useState<
    Record<ColumnKey, number>
  >(DEFAULT_COLUMN_WIDTHS);
  const [resizingColumn, setResizingColumn] =
    useState<ColumnKey | null>(null);

  const shellRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const resizeStateRef = useRef<ResizeState>(null);

  useEffect(() => {
    function closeAllDropdowns() {
      setFilterOpen(false);
      setDisplayOpen(false);
      setImportOpen(false);
      setFooterOperationMenu(null);
    }

    function handleOutsideClick(event: MouseEvent) {
      const target = event.target;

      if (!(target instanceof Element)) {
        closeAllDropdowns();
        return;
      }

      if (target.closest("[data-bantico-dropdown-root]")) {
        return;
      }

      closeAllDropdowns();
    }

    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        closeAllDropdowns();
        setCreateOpen(false);
        setViewModalOpen(false);
      }
    }

    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("keydown", handleEscape);

    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("keydown", handleEscape);
    };
  }, []);
  useEffect(() => {
    function handleMouseMove(event: MouseEvent) {
      const state = resizeStateRef.current;
      if (!state) return;

      const nextWidth = Math.max(
        110,
        Math.min(
          520,
          state.startWidth + event.clientX - state.startX,
        ),
      );

      setColumnWidths((current) => ({
        ...current,
        [state.columnKey]: Math.round(nextWidth),
      }));
    }

    function handleMouseUp() {
      resizeStateRef.current = null;
      setResizingColumn(null);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    }

    document.addEventListener("mousemove", handleMouseMove);
    document.addEventListener("mouseup", handleMouseUp);

    return () => {
      document.removeEventListener("mousemove", handleMouseMove);
      document.removeEventListener("mouseup", handleMouseUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
  }, []);


  const filteredContacts = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();

    return contacts
      .filter((contact) => {
        const matchesStage =
          selectedStage === "All" || contact.stage === selectedStage;

        const matchesQuery =
          !normalizedQuery ||
          [
            contact.socialHandle,
            contact.primaryPlatform,
            contact.name,
            contact.company,
            contact.role,
            contact.email,
            contact.relationshipType,
            contact.stage,
            contact.lastConversation,
          ]
            .join(" ")
            .toLowerCase()
            .includes(normalizedQuery);

        return matchesStage && matchesQuery;
      })
      .sort((first, second) =>
        sortDirection === "desc"
          ? second.lastInteractionMs - first.lastInteractionMs
          : first.lastInteractionMs - second.lastInteractionMs,
      );
  }, [contacts, query, selectedStage, sortDirection]);

  const allSelected =
    filteredContacts.length > 0 &&
    filteredContacts.every((contact) =>
      selectedIds.includes(contact.id),
    );

  const someSelected =
    selectedIds.length > 0 && !allSelected;

  const displayedColumns = COLUMNS.filter((column) =>
    visibleColumns.includes(column.key),
  ).map((column) => ({
    ...column,
    width: columnWidths[column.key] ?? column.width,
  }));

  const tableMinWidth =
    48 +
    displayedColumns.reduce(
      (total, column) => total + column.width,
      0,
    );

  function updateContact(
    id: string,
    patch: Partial<SocialContact>,
  ) {
    setContacts((current) =>
      current.map((contact) =>
        contact.id === id ? { ...contact, ...patch } : contact,
      ),
    );
  }

  function startColumnResize(
    event: React.MouseEvent<HTMLButtonElement>,
    columnKey: ColumnKey,
    currentWidth: number,
  ) {
    event.preventDefault();
    event.stopPropagation();

    resizeStateRef.current = {
      columnKey,
      startX: event.clientX,
      startWidth: currentWidth,
    };

    setResizingColumn(columnKey);
    setFilterOpen(false);
    setDisplayOpen(false);
    setImportOpen(false);
    setFooterOperationMenu(null);

    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
  }

  function openFooterOperationMenu(
    columnKey: ColumnKey,
    button: HTMLButtonElement,
  ) {
    const rect = button.getBoundingClientRect();
    const menuWidth = 196;

    setFilterOpen(false);
    setDisplayOpen(false);
    setImportOpen(false);

    setFooterOperationMenu((current) => {
      if (current?.columnKey === columnKey) {
        return null;
      }

      return {
        columnKey,
        top: Math.min(window.innerHeight - 180, rect.bottom + 5),
        left: Math.max(
          8,
          Math.min(
            rect.left,
            window.innerWidth - menuWidth - 8,
          ),
        ),
      };
    });
  }

  function getFooterOperationResult(
    columnKey: ColumnKey,
    operation: FooterOperation,
  ) {
    if (!filteredContacts.length) {
      return operation === "percentEmpty" ||
        operation === "percentFilled"
        ? "0%"
        : "0";
    }

    if (
      columnKey === "lastInteraction" &&
      (operation === "earliest" || operation === "latest")
    ) {
      const sorted = [...filteredContacts].sort(
        (first, second) =>
          first.lastInteractionMs - second.lastInteractionMs,
      );

      const result =
        operation === "earliest"
          ? sorted[0]
          : sorted[sorted.length - 1];

      return result?.lastInteraction || "—";
    }

    const values = filteredContacts.map((contact) =>
      String(getColumnValue(contact, columnKey) || "").trim(),
    );

    const filled = values.filter(Boolean).length;
    const empty = values.length - filled;

    switch (operation) {
      case "countEmpty":
        return String(empty);
      case "countFilled":
        return String(filled);
      case "percentEmpty":
        return `${Math.round((empty / values.length) * 100)}%`;
      case "percentFilled":
        return `${Math.round((filled / values.length) * 100)}%`;
      case "earliest":
      case "latest":
        return "—";
    }
  }

  function exportCsv() {
    const headers = [
      "Social handle",
      "Primary platform",
      "Name",
      "Company",
      "Role",
      "Email",
      "Relationship type",
      "Relationship stage",
      "Last interaction",
      "Last conversation",
      "Social profile",
    ];

    const rows = contacts.map((contact) =>
      [
        contact.socialHandle,
            contact.primaryPlatform,
        contact.name,
        contact.company,
        contact.role,
        contact.email,
        contact.relationshipType,
        contact.stage,
        contact.lastInteraction,
        contact.lastConversation,
        contact.profileUrl,
      ]
        .map(csvEscape)
        .join(","),
    );

    const blob = new Blob([[headers.join(","), ...rows].join("\n")], {
      type: "text/csv;charset=utf-8",
    });

    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "bantico-social-contacts.csv";
    anchor.click();
    URL.revokeObjectURL(url);
    setImportOpen(false);
  }

  async function importCsv(file: File) {
    const text = await file.text();
    const lines = text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);

    if (lines.length < 2) return;

    const headers = parseCsvLine(lines[0]).map((header) =>
      header.toLowerCase(),
    );

    const findValue = (values: string[], names: string[]) => {
      const index = headers.findIndex((header) =>
        names.includes(header),
      );

      return index >= 0 ? values[index] || "" : "";
    };

    const imported = lines.slice(1).map((line, index) => {
      const values = parseCsvLine(line);
      const socialHandle =
        findValue(values, ["social handle", "handle", "username"]) ||
        `imported_contact_${index + 1}`;
      const rawPlatform =
        findValue(values, ["primary platform", "platform"]) || "Instagram";
      const platformValue = (
        Object.keys(PLATFORM_DOMAINS) as SocialPlatform[]
      ).find(
        (platform) =>
          platform.toLowerCase() === rawPlatform.trim().toLowerCase(),
      ) || "Instagram";
      const relationshipValue =
        findValue(values, ["relationship type", "type"]) || "Follower";

      return {
        id: `imported-${Date.now()}-${index}`,
        socialHandle,
        primaryPlatform: platformValue,
        name: findValue(values, ["name"]),
        company: findValue(values, ["company"]),
        role: findValue(values, ["role", "job title"]),
        email: findValue(values, ["email"]),
        relationshipType: relationshipValue as RelationshipType,
        stage: "New" as ContactStage,
        lastInteraction: "Just now",
        lastInteractionMs: Date.now() - index,
        lastConversation:
          findValue(values, ["last conversation", "conversation"]) ||
          "Imported from CSV.",
        profileUrl:
          findValue(values, ["social profile", "profile"]) || "#",
      };
    });

    setContacts((current) => [...imported, ...current]);
    setImportOpen(false);
  }

  function renderCell(contact: SocialContact, key: ColumnKey) {
    const inputClass =
      "h-full w-full min-w-0 border-0 bg-transparent px-0 text-[12px] text-[#3d3d3d] outline-none placeholder:text-[#a5a5a5] focus:outline-none";

    switch (key) {
      case "socialHandle":
        return (
          <div className="flex min-w-0 items-center gap-2">
            <InitialAvatar
              socialHandle={contact.socialHandle}
              name={contact.name}
            />
            <input
              value={contact.socialHandle}
              onChange={(event) =>
                updateContact(contact.id, {
                  socialHandle: event.target.value,
                })
              }
              className={`${inputClass} font-medium`}
            />
          </div>
        );

      case "platform":
        return (
          <div className="flex min-w-0 items-center gap-2">
            <PlatformLogo platform={contact.primaryPlatform} size={17} />
            <select
              value={contact.primaryPlatform}
              onChange={(event) =>
                updateContact(contact.id, {
                  primaryPlatform: event.target.value as SocialPlatform,
                })
              }
              className="h-[28px] min-w-0 flex-1 border-0 bg-transparent text-[12px] text-[#3d3d3d] outline-none"
            >
              {(Object.keys(PLATFORM_DOMAINS) as SocialPlatform[]).map(
                (platform) => (
                  <option key={platform} value={platform}>
                    {platform}
                  </option>
                ),
              )}
            </select>
          </div>
        );

      case "name":
        return (
          <input
            value={contact.name}
            placeholder="Not identified"
            onChange={(event) =>
              updateContact(contact.id, { name: event.target.value })
            }
            className={inputClass}
          />
        );

      case "company":
        return (
          <div className="flex min-w-0 items-center gap-2">
            <span className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full bg-[#f0f0f0] text-[#777777]">
              <Building2 className="h-[11px] w-[11px]" />
            </span>
            <input
              value={contact.company}
              placeholder="Not identified"
              onChange={(event) =>
                updateContact(contact.id, {
                  company: event.target.value,
                })
              }
              className={inputClass}
            />
          </div>
        );

      case "role":
        return (
          <input
            value={contact.role}
            placeholder="Role"
            onChange={(event) =>
              updateContact(contact.id, { role: event.target.value })
            }
            className={inputClass}
          />
        );

      case "email":
        return (
          <div className="flex min-w-0 items-center gap-2">
            {contact.email ? (
              <Mail className="h-[13px] w-[13px] shrink-0 text-[#4c6edb]" />
            ) : null}
            <input
              value={contact.email}
              placeholder="Not identified"
              onChange={(event) =>
                updateContact(contact.id, {
                  email: event.target.value,
                })
              }
              className={`${inputClass} ${
                contact.email ? "text-[#315BEF]" : ""
              }`}
            />
          </div>
        );

      case "relationshipType":
        return (
          <span className="inline-flex h-[23px] max-w-full items-center rounded-[6px] bg-[#f1f1f1] px-2 text-[11px] font-medium text-[#555555]">
            <span className="truncate">{contact.relationshipType}</span>
          </span>
        );

      case "stage":
        return <StagePill stage={contact.stage} />;

      case "lastInteraction":
        return (
          <span className="text-[12px] text-[#555555]">
            {contact.lastInteraction}
          </span>
        );

      case "lastConversation":
        return (
          <span
            title={contact.lastConversation}
            className="block truncate text-[12px] text-[#5f5f5f]"
          >
            {contact.lastConversation}
          </span>
        );

      case "profile":
        return (
          <a
            href={contact.profileUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 text-[12px] text-[#555555] hover:text-[#222222]"
          >
            Open profile
            <ExternalLink className="h-[12px] w-[12px]" />
          </a>
        );
    }
  }

  return (
    <div
      ref={shellRef}
      className="bantico-social-relationships relative flex h-full min-h-0 w-full flex-col overflow-hidden bg-white text-[#2c2c2c] antialiased"
      style={{
        fontFamily:
          '"OpenRunde","Inter",ui-sans-serif,system-ui,sans-serif',
        letterSpacing: "-0.015em",
      }}
    >
      <style>{`
        .bantico-social-relationships,
        .bantico-social-relationships * {
          box-sizing: border-box;
        }

        .bantico-social-relationships {
          scrollbar-width: none;
        }

        .bantico-social-relationships ::-webkit-scrollbar {
          width: 0;
          height: 0;
          display: none;
        }

        .bantico-social-relationships input {
          box-shadow: none;
        }

        .bantico-social-relationships input:focus {
          outline: none;
          box-shadow: none;
        }

        .bantico-contact-row:hover td {
          background: #fbfbfb;
        }

        .bantico-contact-row:hover .bantico-sticky-cell {
          background: #fbfbfb !important;
        }

        .bantico-contact-row-selected td,
        .bantico-contact-row-selected .bantico-sticky-cell {
          background: #f4f2ff !important;
        }
      `}</style>

      <CreateContactModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreate={(contact) =>
          setContacts((current) => [contact, ...current])
        }
      />

      <CreateViewModal
        open={viewModalOpen}
        onClose={() => setViewModalOpen(false)}
        onCreate={(name) => setActiveView(name)}
      />

      <input
        ref={fileInputRef}
        type="file"
        accept=".csv,text/csv"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];

          if (file) {
            void importCsv(file);
          }

          event.currentTarget.value = "";
        }}
      />

      <header className="flex h-[44px] shrink-0 items-center justify-between border-b border-[#e8e8e8] px-[14px]">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex items-center gap-1.5 text-[13px] font-medium text-[#2f2f2f]">
            <UsersRound className="h-[15px] w-[15px]" strokeWidth={1.8} />
            <span>Social relationships</span>
          </div>

          <button
            type="button"
            onClick={() => {
              setSelectedStage("All");
              setActiveView("All relationships");
            }}
            className="ml-1 inline-flex h-[28px] items-center gap-1.5 rounded-[6px] border border-[#dedede] bg-[#f3f3f3] px-2.5 text-[12px] font-medium text-[#383838]"
          >
            <Table2 className="h-[14px] w-[14px]" strokeWidth={1.8} />
            {activeView}
          </button>

          <button
            type="button"
            aria-label="Add view"
            title="Add view"
            onClick={() => {
              setViewModalOpen(true);
              setFilterOpen(false);
              setDisplayOpen(false);
              setImportOpen(false);
              setFooterOperationMenu(null);
            }}
            className="flex h-7 w-7 items-center justify-center rounded-[6px] text-[#8a8a8a] hover:bg-[#f4f4f4] hover:text-[#555555]"
          >
            <Plus className="h-[15px] w-[15px]" strokeWidth={1.7} />
          </button>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <div data-bantico-dropdown-root className="relative">
            <button
              type="button"
              onClick={() => {
                setImportOpen((current) => !current);
                setDisplayOpen(false);
                setFilterOpen(false);
              }}
              className="inline-flex h-[28px] items-center gap-1.5 rounded-[6px] px-2 text-[12px] font-medium text-[#3d3d3d] hover:bg-[#f5f5f5]"
            >
              <Upload className="h-[14px] w-[14px]" strokeWidth={1.7} />
              Import / Export
              <ChevronDown className="h-[13px] w-[13px] text-[#777777]" />
            </button>

            {importOpen ? (
              <div className="absolute right-0 top-[34px] z-[120] w-[174px] rounded-[8px] border border-black/[0.08] bg-white p-1 shadow-[0_10px_30px_rgba(0,0,0,0.12)]">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex h-8 w-full items-center rounded-[6px] px-2 text-left text-[12px] text-[#444444] hover:bg-[#f4f4f4]"
                >
                  Import CSV
                </button>
                <button
                  type="button"
                  onClick={exportCsv}
                  className="flex h-8 w-full items-center rounded-[6px] px-2 text-left text-[12px] text-[#444444] hover:bg-[#f4f4f4]"
                >
                  Export CSV
                </button>
              </div>
            ) : null}
          </div>

          <button
            type="button"
            onClick={() => {
              setCreateOpen(true);
              setFilterOpen(false);
              setDisplayOpen(false);
              setImportOpen(false);
              setFooterOperationMenu(null);
            }}
            className="inline-flex h-[30px] items-center gap-1.5 rounded-[6px] border border-[#dcdcdc] bg-white px-3 text-[12px] font-medium text-[#333333] shadow-[0_1px_2px_rgba(0,0,0,0.04)] hover:bg-[#f8f8f8]"
          >
            <Plus className="h-[14px] w-[14px]" strokeWidth={1.8} />
            Create relationship
          </button>
        </div>
      </header>

      <div className="flex h-[38px] shrink-0 items-center justify-between border-b border-[#eeeeee] px-[14px]">
        <div className="flex min-w-0 items-center gap-2">
          <div data-bantico-dropdown-root className="relative">
            <SmallButton
              active={filterOpen || selectedStage !== "All"}
              onClick={() => {
                setFilterOpen((current) => !current);
                setDisplayOpen(false);
                setImportOpen(false);
              }}
            >
              <Filter className="h-[13px] w-[13px]" strokeWidth={1.8} />
              Filter
              {selectedStage !== "All" ? (
                <span className="ml-0.5 rounded-[4px] bg-[#e8e8e8] px-1.5 text-[10px]">
                  1
                </span>
              ) : null}
            </SmallButton>

            {filterOpen ? (
              <div className="absolute left-0 top-[34px] z-[120] w-[190px] rounded-[8px] border border-black/[0.08] bg-white p-1 shadow-[0_10px_30px_rgba(0,0,0,0.12)]">
                <div className="px-2 pb-1 pt-1 text-[10px] font-medium uppercase tracking-[0.06em] text-[#999999]">
                  Relationship stage
                </div>

                {STAGES.map((stage) => (
                  <button
                    key={stage}
                    type="button"
                    onClick={() => {
                      setSelectedStage(stage);
                      setFilterOpen(false);
                    }}
                    className="flex h-8 w-full items-center justify-between rounded-[6px] px-2 text-left text-[12px] text-[#444444] hover:bg-[#f4f4f4]"
                  >
                    <span>{stage}</span>
                    {selectedStage === stage ? (
                      <Check className="h-[13px] w-[13px]" />
                    ) : null}
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          {searchOpen ? (
            <div className="flex h-[28px] w-[250px] items-center rounded-[6px] border border-[#d8d8d8] bg-white px-2">
              <Search className="h-[13px] w-[13px] shrink-0 text-[#777777]" />
              <input
                autoFocus
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search people, handles, platforms, or conversations"
                className="min-w-0 flex-1 bg-transparent px-2 text-[12px] text-[#353535] outline-none placeholder:text-[#aaaaaa]"
              />
              <button
                type="button"
                onClick={() => {
                  setQuery("");
                  setSearchOpen(false);
                }}
                aria-label="Close search"
                className="text-[#999999] hover:text-[#555555]"
              >
                <X className="h-[13px] w-[13px]" />
              </button>
            </div>
          ) : (
            <SmallButton
              ariaLabel="Search"
              onClick={() => setSearchOpen(true)}
            >
              <Search className="h-[14px] w-[14px]" strokeWidth={1.8} />
            </SmallButton>
          )}

          {selectedIds.length > 0 ? (
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="inline-flex h-[28px] items-center rounded-[6px] bg-[#f1efff] px-2 text-[11px] font-medium text-[#6d5bd0]"
            >
              {selectedIds.length} selected
            </button>
          ) : null}
        </div>

        <div data-bantico-dropdown-root className="relative">
          <SmallButton
            active={displayOpen}
            onClick={() => {
              setDisplayOpen((current) => !current);
              setFilterOpen(false);
              setImportOpen(false);
            }}
          >
            <SlidersHorizontal
              className="h-[13px] w-[13px]"
              strokeWidth={1.8}
            />
            Display
          </SmallButton>

          {displayOpen ? (
            <div className="absolute right-0 top-[34px] z-[120] w-[220px] rounded-[8px] border border-black/[0.08] bg-white p-1 shadow-[0_10px_30px_rgba(0,0,0,0.12)]">
              <div className="flex items-center justify-between px-2 pb-1 pt-1">
                <span className="text-[10px] font-medium uppercase tracking-[0.06em] text-[#999999]">
                  Columns
                </span>

                <button
                  type="button"
                  onClick={() =>
                    setVisibleColumns(DEFAULT_VISIBLE_COLUMNS)
                  }
                  className="text-[10px] font-medium text-[#888888] hover:text-[#444444]"
                >
                  Reset
                </button>
              </div>

              {COLUMNS.map((column) => {
                const visible = visibleColumns.includes(column.key);
                const cannotHide =
                  visible && visibleColumns.length === 1;

                return (
                  <button
                    key={column.key}
                    type="button"
                    disabled={cannotHide}
                    onClick={() =>
                      setVisibleColumns((current) =>
                        current.includes(column.key)
                          ? current.filter((key) => key !== column.key)
                          : [...current, column.key],
                      )
                    }
                    className="flex h-8 w-full items-center justify-between rounded-[6px] px-2 text-left text-[12px] text-[#444444] hover:bg-[#f4f4f4] disabled:opacity-40"
                  >
                    <span>{column.label}</span>
                    {visible ? (
                      <Check className="h-[13px] w-[13px]" />
                    ) : null}
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-auto bg-white [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <table
          className="table-fixed border-collapse text-left"
          style={{
            minWidth: tableMinWidth,
            width: tableMinWidth,
          }}
        >
          <colgroup>
            <col style={{ width: 48 }} />
            {displayedColumns.map((column) => (
              <col
                key={column.key}
                style={{ width: column.width }}
              />
            ))}
          </colgroup>

          <thead>
            <tr className="h-[42px] border-b border-[#e8e8e8] bg-[#fcfcfc] text-[12px] text-[#777777]">
              <th
                className="sticky left-0 top-0 z-[70] border-r border-[#e8e8e8] bg-[#fcfcfc] px-0"
                style={{ width: 48 }}
              >
                <div className="flex h-[42px] items-center justify-center">
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={
                      someSelected ? "mixed" : allSelected
                    }
                    aria-label={
                      allSelected ? "Deselect all" : "Select all"
                    }
                    onClick={() => {
                      if (allSelected) {
                        setSelectedIds((current) =>
                          current.filter(
                            (id) =>
                              !filteredContacts.some(
                                (contact) => contact.id === id,
                              ),
                          ),
                        );
                      } else {
                        setSelectedIds((current) => [
                          ...new Set([
                            ...current,
                            ...filteredContacts.map(
                              (contact) => contact.id,
                            ),
                          ]),
                        ]);
                      }
                    }}
                    className={[
                      "flex h-[16px] w-[16px] items-center justify-center rounded-[4px] border",
                      allSelected || someSelected
                        ? "border-[#8677FF] bg-[#8677FF] text-white"
                        : "border-[#cfcfcf] bg-white text-transparent",
                    ].join(" ")}
                  >
                    {allSelected ? (
                      <Check className="h-[11px] w-[11px]" />
                    ) : someSelected ? (
                      <span className="h-[1.5px] w-[8px] bg-white" />
                    ) : null}
                  </button>
                </div>
              </th>

              {displayedColumns.map((column, index) => {
                const stickyUsername = column.key === "socialHandle";

                return (
                  <th
                    key={column.key}
                    className={[
                      "sticky top-0 z-[50] overflow-visible border-r border-[#e8e8e8] bg-[#fcfcfc] px-[14px] font-normal",
                      stickyUsername ? "left-[48px] z-[60]" : "",
                      resizingColumn === column.key
                        ? "shadow-[inset_-2px_0_0_#8677FF]"
                        : "",
                    ].join(" ")}
                    style={{ width: column.width }}
                  >
                    <div className="flex h-[42px] min-w-0 items-center justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-2">
                        <HeaderIcon column={column.key} />
                        <span className="truncate">{column.label}</span>
                      </span>

                      {column.key === "lastInteraction" ? (
                        <button
                          type="button"
                          aria-label="Sort by last interaction"
                          onClick={() =>
                            setSortDirection((current) =>
                              current === "desc" ? "asc" : "desc",
                            )
                          }
                          className="flex h-6 w-6 items-center justify-center rounded-[5px] text-[#777777] hover:bg-[#eeeeee]"
                        >
                          {sortDirection === "desc" ? (
                            <ArrowDown className="h-[14px] w-[14px]" />
                          ) : (
                            <ArrowUp className="h-[14px] w-[14px]" />
                          )}
                        </button>
                      ) : index === displayedColumns.length - 1 ? null : (
                        <span className="h-6 w-1" />
                      )}
                    </div>

                    <button
                      type="button"
                      role="separator"
                      tabIndex={0}
                      aria-orientation="vertical"
                      aria-valuenow={Math.round(column.width)}
                      aria-valuemin={78}
                      aria-valuemax={800}
                      aria-label={`Resize ${column.label} column`}
                      onMouseDown={(event) =>
                        startColumnResize(
                          event,
                          column.key,
                          column.width,
                        )
                      }
                      onDoubleClick={() =>
                        setColumnWidths((current) => ({
                          ...current,
                          [column.key]:
                            DEFAULT_COLUMN_WIDTHS[column.key],
                        }))
                      }
                      onKeyDown={(event) => {
                        if (
                          event.key !== "ArrowLeft" &&
                          event.key !== "ArrowRight"
                        ) {
                          return;
                        }

                        event.preventDefault();

                        const adjustment =
                          event.key === "ArrowRight" ? 10 : -10;

                        setColumnWidths((current) => ({
                          ...current,
                          [column.key]: Math.max(
                            78,
                            Math.min(
                              800,
                              (current[column.key] ??
                                DEFAULT_COLUMN_WIDTHS[column.key]) +
                                adjustment,
                            ),
                          ),
                        }));
                      }}
                      className={[
                        "group/column-resize absolute -right-1 top-0 bottom-0 z-[100]",
                        "flex w-2 cursor-col-resize items-stretch justify-center",
                        "border-none bg-transparent p-0 outline-none select-none",
                        "[pointer-events:auto] [touch-action:none] [will-change:transform]",
                      ].join(" ")}
                    >
                      <span
                        className={[
                          "mx-auto h-full w-[2px] bg-[#8677FF] transition-opacity",
                          resizingColumn === column.key
                            ? "opacity-100"
                            : "opacity-0 group-hover/column-resize:opacity-40 group-focus-visible/column-resize:opacity-100",
                        ].join(" ")}
                      />
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>

          <tbody>
            {filteredContacts.map((contact) => {
              const selected = selectedIds.includes(contact.id);

              return (
                <tr
                  key={contact.id}
                  className={[
                    "bantico-contact-row h-[42px] border-b border-[#ececec] text-[12px] text-[#373737]",
                    selected ? "bantico-contact-row-selected" : "",
                  ].join(" ")}
                >
                  <td
                    className="bantico-sticky-cell sticky left-0 z-[40] border-r border-[#e8e8e8] bg-white px-0"
                    style={{ width: 48 }}
                  >
                    <div className="flex h-[42px] items-center justify-center">
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={selected}
                        aria-label={
                          selected
                            ? `Deselect ${contact.socialHandle}`
                            : `Select ${contact.socialHandle}`
                        }
                        onClick={() =>
                          setSelectedIds((current) =>
                            selected
                              ? current.filter(
                                  (id) => id !== contact.id,
                                )
                              : [...current, contact.id],
                          )
                        }
                        className={[
                          "flex h-[16px] w-[16px] items-center justify-center rounded-[4px] border",
                          selected
                            ? "border-[#8677FF] bg-[#8677FF] text-white"
                            : "border-[#d0d0d0] bg-white text-transparent",
                        ].join(" ")}
                      >
                        {selected ? (
                          <Check className="h-[11px] w-[11px]" />
                        ) : null}
                      </button>
                    </div>
                  </td>

                  {displayedColumns.map((column) => {
                    const stickyUsername = column.key === "socialHandle";

                    return (
                      <td
                        key={column.key}
                        className={[
                          "h-[42px] min-w-0 border-r border-[#e8e8e8] px-[14px]",
                          stickyUsername
                            ? "bantico-sticky-cell sticky left-[48px] z-[35] bg-white"
                            : "",
                          resizingColumn === column.key
                            ? "shadow-[inset_-2px_0_0_#8677FF]"
                            : "",
                        ].join(" ")}
                        style={{ width: column.width }}
                      >
                        <div className="flex h-[42px] min-w-0 items-center">
                          {renderCell(contact, column.key)}
                        </div>
                      </td>
                    );
                  })}
                </tr>
              );
            })}

            {filteredContacts.length === 0 ? (
              <tr>
                <td
                  colSpan={displayedColumns.length + 1}
                  className="h-[130px] border-b border-[#ececec] text-center text-[12px] text-[#999999]"
                >
                  No social contacts match this view.
                </td>
              </tr>
            ) : null}
          </tbody>

          <tfoot>
            <tr className="h-[42px] border-b border-[#e8e8e8] text-[12px] text-[#a1a1a1]">
              <td className="sticky left-0 z-[30] border-r border-[#e8e8e8] bg-white" />

              {displayedColumns.map((column, index) => {
                const operation = footerOperations[column.key];
                const result = operation
                  ? getFooterOperationResult(column.key, operation)
                  : "";

                return (
                  <td
                    key={column.key}
                    className={[
                      "border-r border-[#e8e8e8] px-[14px]",
                      column.key === "socialHandle"
                        ? "sticky left-[48px] z-[25] bg-white"
                        : "",
                      resizingColumn === column.key
                        ? "shadow-[inset_-2px_0_0_#8677FF]"
                        : "",
                    ].join(" ")}
                  >
                    {index === 0 ? (
                      <div className="flex justify-end text-[#666666]">
                        {filteredContacts.length} count
                      </div>
                    ) : (
                      <div
                        data-bantico-dropdown-root
                        className="flex h-full items-center justify-center"
                      >
                        <button
                          type="button"
                          onClick={(event) =>
                            openFooterOperationMenu(
                              column.key,
                              event.currentTarget,
                            )
                          }
                          className={[
                            "flex max-w-full items-center justify-center gap-1.5 rounded-[5px] px-2 py-1 hover:bg-[#f5f5f5] hover:text-[#666666]",
                            operation ? "text-[#666666]" : "",
                          ].join(" ")}
                        >
                          {operation ? (
                            <>
                              <span className="truncate">
                                {getOperationLabel(operation)}
                              </span>
                              <span className="shrink-0 font-medium text-[#3f3f3f]">
                                {result}
                              </span>
                            </>
                          ) : (
                            <>
                              <Plus className="h-[13px] w-[13px]" />
                              Add operation
                            </>
                          )}
                        </button>
                      </div>
                    )}
                  </td>
                );
              })}
            </tr>
          </tfoot>
        </table>
      </div>
      {footerOperationMenu && typeof document !== "undefined"
        ? createPortal(
            <div
              data-bantico-dropdown-root
              className="fixed z-[260] w-[196px] overflow-hidden rounded-[8px] border border-black/[0.08] bg-white py-1 shadow-[0_10px_30px_rgba(0,0,0,0.12)]"
              style={{
                top: footerOperationMenu.top,
                left: footerOperationMenu.left,
              }}
            >
              {footerOperationMenu.columnKey === "lastInteraction" ? (
                <>
                  {(["earliest", "latest"] as TimeFooterOperation[]).map(
                    (operation) => (
                      <button
                        key={operation}
                        type="button"
                        onClick={() => {
                          setFooterOperations((current) => ({
                            ...current,
                            [footerOperationMenu.columnKey]: operation,
                          }));
                          setFooterOperationMenu(null);
                        }}
                        className="flex h-8 w-full items-center px-3 text-left text-[12px] text-[#444444] hover:bg-[#f4f4f4]"
                      >
                        {getOperationLabel(operation)}
                      </button>
                    ),
                  )}
                </>
              ) : (
                <>
                  {(
                    [
                      "countEmpty",
                      "countFilled",
                      "percentEmpty",
                      "percentFilled",
                    ] as TextFooterOperation[]
                  ).map((operation) => (
                    <button
                      key={operation}
                      type="button"
                      onClick={() => {
                        setFooterOperations((current) => ({
                          ...current,
                          [footerOperationMenu.columnKey]: operation,
                        }));
                        setFooterOperationMenu(null);
                      }}
                      className="flex h-8 w-full items-center px-3 text-left text-[12px] text-[#444444] hover:bg-[#f4f4f4]"
                    >
                      {getOperationLabel(operation)}
                    </button>
                  ))}
                </>
              )}

              <div className="my-1 h-px bg-[#ededed]" />

              <button
                type="button"
                onClick={() => {
                  setFooterOperations((current) => {
                    const next = { ...current };
                    delete next[footerOperationMenu.columnKey];
                    return next;
                  });
                  setFooterOperationMenu(null);
                }}
                className="flex h-8 w-full items-center px-3 text-left text-[12px] text-[#444444] hover:bg-[#f4f4f4]"
              >
                Clear
              </button>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}