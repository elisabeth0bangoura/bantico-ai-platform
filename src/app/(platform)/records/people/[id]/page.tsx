"use client";

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import {
  Activity,
  AlignLeft,
  AtSign,
  BriefcaseBusiness,
  Building2,
  CalendarDays,
  Check,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  ExternalLink,
  Facebook,
  FileText,
  Filter,
  Globe2,
  Hash,
  Instagram,
  Link2,
  Linkedin,
  ListPlus,
  Mail,
  MapPin,
  MessageCircle,
  MoreHorizontal,
  PanelRightClose,
  Pencil,
  Phone,
  Plus,
  Search,
  Send,
  Share2,
  Smile,
  Sparkles,
  Star,
  UserRound,
  UsersRound,
  Workflow,
  X,
  Zap,
} from "lucide-react";

type ConnectionStrength =
  | "Very weak"
  | "Weak"
  | "Moderate"
  | "Strong"
  | "Very strong";

type MainTab =
  | "overview"
  | "activity"
  | "emails"
  | "calls"
  | "company"
  | "notes"
  | "tasks"
  | "files";

type EditableField =
  | "displayName"
  | "email"
  | "description"
  | "company"
  | "jobTitle"
  | "phone"
  | "location"
  | "angelList"
  | "facebook"
  | "instagram"
  | "linkedin"
  | "twitter"
  | "twitterFollowerCount"
  | "associatedDeals"
  | "associatedUsers";

type PersonRecord = {
  id: string;
  redditUsername: string;
  displayName: string;
  email: string;
  company: string;
  jobTitle: string;
  description: string;
  phone: string;
  location: string;
  redditProfileUrl: string;
  connectionStrength: ConnectionStrength;
  owner: string;
  lists: string[];
  lastContacted: string;
  lastReply: string;
  angelList: string;
  facebook: string;
  instagram: string;
  linkedin: string;
  twitter: string;
  twitterFollowerCount: string;
  associatedDeals: string;
  associatedUsers: string;
};

type NoteItem = {
  id: string;
  text: string;
  timestamp: string;
};

type TaskItem = {
  id: string;
  title: string;
  completed: boolean;
  timestamp: string;
};

type CommentItem = {
  id: string;
  text: string;
  timestamp: string;
};

const PEOPLE_STORAGE_KEY = "bantico:people-contacts:v2";

const DEFAULT_PERSON: PersonRecord = {
  id: "person-001",
  redditUsername: "u/shopifyfounder92",
  displayName: "u/shopifyfounder92",
  email: "maya@northstarcommerce.com",
  company: "Northstar Commerce",
  jobTitle: "Founder",
  description:
    "E-commerce founder saved from Reddit and added to Bantico for relationship management.",
  phone: "",
  location: "",
  redditProfileUrl: "https://www.reddit.com/user/shopifyfounder92",
  connectionStrength: "Strong",
  owner: "Elisabeth Bangoura",
  lists: ["Shopify customer CRM"],
  lastContacted: "6 minutes ago",
  lastReply: "4 minutes ago",
  angelList: "",
  facebook: "",
  instagram: "",
  linkedin: "",
  twitter: "",
  twitterFollowerCount: "",
  associatedDeals: "",
  associatedUsers: "",
};

const FALLBACK_PEOPLE: PersonRecord[] = [
  DEFAULT_PERSON,
  {
    ...DEFAULT_PERSON,
    id: "person-002",
    redditUsername: "u/saasbuilder_",
    displayName: "u/saasbuilder_",
    email: "",
    company: "Buildflow",
    description:
      "SaaS founder saved from Reddit. Email has not been captured yet.",
    connectionStrength: "Weak",
    lists: ["CRM replacement prospects"],
    lastContacted: "about 1 hour ago",
    lastReply: "No reply",
    redditProfileUrl: "https://www.reddit.com/user/saasbuilder_",
  },
  {
    ...DEFAULT_PERSON,
    id: "person-003",
    redditUsername: "u/dtcbrandowner",
    displayName: "u/dtcbrandowner",
    email: "",
    company: "Sunday Form",
    jobTitle: "Owner",
    description:
      "DTC brand owner captured manually through the Bantico browser extension.",
    connectionStrength: "Very weak",
    lists: [],
    lastContacted: "about 21 hours ago",
    lastReply: "No reply",
    redditProfileUrl: "https://www.reddit.com/user/dtcbrandowner",
  },
];

function forceRadius(node: HTMLElement | null, radius = "7px") {
  if (!node) return;
  node.style.setProperty("border-radius", radius, "important");
}

function roundedStyle(radius = 7): React.CSSProperties {
  return { borderRadius: `${radius}px` };
}

function strengthColor(strength: ConnectionStrength) {
  switch (strength) {
    case "Very strong":
      return "#00b875";
    case "Strong":
      return "#4b8fe6";
    case "Moderate":
      return "#f5a300";
    case "Weak":
      return "#ff6b1a";
    default:
      return "#ff5454";
  }
}

function normalizePerson(
  raw: Partial<PersonRecord> & {
    id?: string;
    redditUsername?: string;
    displayName?: string;
  },
): PersonRecord {
  const username =
    raw.redditUsername ||
    raw.displayName ||
    (typeof raw.email === "string" && raw.email
      ? raw.email
      : "Unnamed Person");

  const profilePath = username.replace(/^u\//, "");

  return {
    id: raw.id || `person-${Date.now()}`,
    redditUsername: username,
    displayName: raw.displayName || username,
    email: raw.email || "",
    company: raw.company || "",
    jobTitle: raw.jobTitle || "",
    description: raw.description || "",
    phone: raw.phone || "",
    location: raw.location || "",
    redditProfileUrl:
      raw.redditProfileUrl ||
      `https://www.reddit.com/user/${encodeURIComponent(profilePath)}`,
    connectionStrength: raw.connectionStrength || "Very weak",
    owner: raw.owner || "Elisabeth Bangoura",
    lists: Array.isArray(raw.lists) ? raw.lists : [],
    lastContacted: raw.lastContacted || "No contact",
    lastReply: raw.lastReply || "No reply",
    angelList: raw.angelList || "",
    facebook: raw.facebook || "",
    instagram: raw.instagram || "",
    linkedin: raw.linkedin || "",
    twitter: raw.twitter || "",
    twitterFollowerCount: raw.twitterFollowerCount || "",
    associatedDeals: raw.associatedDeals || "",
    associatedUsers: raw.associatedUsers || "",
  };
}

function readPeopleFromStorage(): PersonRecord[] {
  if (typeof window === "undefined") return FALLBACK_PEOPLE;

  try {
    const stored = window.localStorage.getItem(PEOPLE_STORAGE_KEY);
    if (!stored) return FALLBACK_PEOPLE;

    const parsed = JSON.parse(stored);
    if (!Array.isArray(parsed)) return FALLBACK_PEOPLE;

    return parsed.map((item) => normalizePerson(item));
  } catch {
    return FALLBACK_PEOPLE;
  }
}

function PersonAvatar({ size = 32 }: { size?: number }) {
  return (
    <span
      ref={(node) => forceRadius(node, "9999px")}
      className="flex shrink-0 items-center justify-center overflow-hidden border border-[#e3e4e6] bg-[#f1f2f3] text-[#8a8c90]"
      style={{
        width: size,
        height: size,
        borderRadius: "9999px",
      }}
    >
      <UserRound
        className={size >= 30 ? "h-[18px] w-[18px]" : "h-[12px] w-[12px]"}
        strokeWidth={1.7}
      />
    </span>
  );
}

function IconButton({
  label,
  children,
  onClick,
  active = false,
}: {
  label: string;
  children: React.ReactNode;
  onClick?: () => void;
  active?: boolean;
}) {
  return (
    <button
      ref={(node) => forceRadius(node, "7px")}
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={[
        "flex h-[28px] w-[28px] shrink-0 items-center justify-center border transition-colors",
        active
          ? "border-[#b9cdf8] bg-[#f4f7ff] text-[#266df0]"
          : "border-[#e1e2e5] bg-white text-[#5f6165] hover:bg-[#f6f7f7]",
      ].join(" ")}
      style={roundedStyle(7)}
    >
      {children}
    </button>
  );
}

function TextButton({
  children,
  onClick,
  primary = false,
  disabled = false,
}: {
  children: React.ReactNode;
  onClick?: () => void;
  primary?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      ref={(node) => forceRadius(node, "7px")}
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={[
        "inline-flex h-[30px] shrink-0 items-center justify-center gap-[6px] border px-[10px] text-[13px] font-[500] transition-colors",
        primary
          ? "border-[#266df0] bg-[#266df0] text-white hover:bg-[#215bc4]"
          : "border-[#e1e2e5] bg-white text-[#303236] hover:bg-[#f6f7f7]",
        disabled ? "cursor-not-allowed opacity-50" : "",
      ].join(" ")}
      style={roundedStyle(7)}
    >
      {children}
    </button>
  );
}

function EditableValue({
  value,
  placeholder,
  field,
  editingField,
  setEditingField,
  onSave,
  type = "text",
  multiline = false,
  link = false,
}: {
  value: string;
  placeholder: string;
  field: EditableField;
  editingField: EditableField | null;
  setEditingField: (field: EditableField | null) => void;
  onSave: (field: EditableField, value: string) => void;
  type?: "text" | "email" | "tel";
  multiline?: boolean;
  link?: boolean;
}) {
  const [draft, setDraft] = useState(value);
  const editing = editingField === field;

  useEffect(() => {
    if (editing) setDraft(value);
  }, [editing, value]);

  if (!editing) {
    return (
      <button
        ref={(node) => forceRadius(node, "6px")}
        type="button"
        onClick={() => setEditingField(field)}
        className={[
          "min-h-[28px] w-full min-w-0 px-[6px] py-[5px] text-left text-[13px] leading-[18px] transition-colors hover:bg-[#f6f7f7]",
          value
            ? link
              ? "text-[#266df0]"
              : "text-[#303236]"
            : "text-[#989a9e]",
        ].join(" ")}
        style={roundedStyle(6)}
      >
        <span className={multiline ? "line-clamp-2" : "block truncate"}>
          {value || placeholder}
        </span>
      </button>
    );
  }

  if (multiline) {
    return (
      <textarea
        autoFocus
        rows={3}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => {
          onSave(field, draft.trim());
          setEditingField(null);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") setEditingField(null);
          if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
            onSave(field, draft.trim());
            setEditingField(null);
          }
        }}
        className="w-full resize-none border border-[#80acff] bg-white px-[8px] py-[7px] text-[13px] leading-[18px] text-[#303236] outline-none ring-2 ring-[#266df01a]"
        style={roundedStyle(7)}
      />
    );
  }

  return (
    <input
      autoFocus
      type={type}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => {
        onSave(field, draft.trim());
        setEditingField(null);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") setEditingField(null);
        if (event.key === "Enter") {
          onSave(field, draft.trim());
          setEditingField(null);
        }
      }}
      className="h-[30px] w-full border border-[#80acff] bg-white px-[8px] text-[13px] text-[#303236] outline-none ring-2 ring-[#266df01a]"
      style={roundedStyle(7)}
    />
  );
}

function DetailRow({
  icon,
  label,
  children,
  compact = false,
}: {
  icon: React.ReactNode;
  label: string;
  children: React.ReactNode;
  compact?: boolean;
}) {
  return (
    <div
      className={[
        "grid items-center gap-[8px] px-[12px]",
        compact
          ? "min-h-[30px] grid-cols-[120px_minmax(0,1fr)]"
          : "min-h-[34px] grid-cols-[120px_minmax(0,1fr)]",
      ].join(" ")}
    >
      <div className="flex min-w-0 items-center gap-[7px] text-[12px] text-[#66686c]">
        <span className="shrink-0 text-[#85878b]">{icon}</span>
        <span className="truncate">{label}</span>
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

function HighlightCard({
  title,
  icon,
  children,
}: {
  title: string;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div
      ref={(node) => forceRadius(node, "10px")}
      className="min-h-[78px] overflow-hidden border border-[#e5e6e8] bg-white"
      style={roundedStyle(10)}
    >
      <div className="flex items-center justify-between px-[11px] pt-[9px] text-[12px] text-[#686a6e]">
        <span className="truncate">{title}</span>
        <span className="shrink-0 text-[#989a9e]">{icon}</span>
      </div>
      <div className="px-[11px] pb-[10px] pt-[12px] text-[13px] text-[#282a2e]">
        {children}
      </div>
    </div>
  );
}

function MutedValue({ children }: { children: React.ReactNode }) {
  return <span className="text-[#8d8f93]">{children}</span>;
}


function InlineAttributeButton({
  children,
  onClick,
}: {
  children: React.ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      ref={(node) => forceRadius(node, "5px")}
      type="button"
      onClick={onClick}
      className="mx-[1px] inline-flex h-[22px] items-center px-[4px] align-middle font-[550] text-[#303236] underline decoration-[#c9cace] decoration-[1px] underline-offset-[3px] transition-colors hover:bg-[#f1f2f3] hover:decoration-[#77797d]"
      style={roundedStyle(5)}
    >
      {children}
    </button>
  );
}

function InlineStatusButton({
  label,
  color,
  onClick,
}: {
  label: string;
  color: string;
  onClick: () => void;
}) {
  return (
    <button
      ref={(node) => forceRadius(node, "5px")}
      type="button"
      onClick={onClick}
      className="mx-[1px] inline-flex h-[22px] items-center gap-[6px] px-[4px] align-middle font-[550] text-[#303236] transition-colors hover:bg-[#f1f2f3]"
      style={roundedStyle(5)}
    >
      <span
        className="h-[7px] w-[7px] shrink-0"
        style={{ borderRadius: "9999px", backgroundColor: color }}
      />
      <span className="underline decoration-[#c9cace] decoration-[1px] underline-offset-[3px]">
        {label}
      </span>
    </button>
  );
}

function InlineListButton({
  listName,
  onClick,
}: {
  listName: string;
  onClick: () => void;
}) {
  return (
    <button
      ref={(node) => forceRadius(node, "5px")}
      type="button"
      onClick={onClick}
      className="mx-[1px] inline-flex h-[23px] min-w-0 items-center gap-[5px] px-[5px] align-middle font-[550] text-[#303236] transition-colors hover:bg-[#f1f2f3]"
      style={roundedStyle(5)}
    >
      <Pencil className="h-[12px] w-[12px] shrink-0" strokeWidth={1.85} />
      <span className="truncate underline decoration-[#c9cace] decoration-[1px] underline-offset-[3px]">
        {listName}
      </span>
    </button>
  );
}

export default function PersonDetailPage() {
  const params = useParams<{ id?: string }>();
  const router = useRouter();

  const personId = Array.isArray(params?.id) ? params.id[0] : params?.id;

  const [people, setPeople] = useState<PersonRecord[]>(FALLBACK_PEOPLE);
  const [person, setPerson] = useState<PersonRecord>(DEFAULT_PERSON);
  const [activeTab, setActiveTab] = useState<MainTab>("overview");
  const [editingField, setEditingField] = useState<EditableField | null>(null);
  const [leftWidth, setLeftWidth] = useState(440);
  const [resizingLeft, setResizingLeft] = useState(false);
  const [expandedAttributes, setExpandedAttributes] = useState(false);
  const [attributeSearch, setAttributeSearch] = useState("");
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [favorite, setFavorite] = useState(false);
  const [showComposeModal, setShowComposeModal] = useState(false);
  const [showListMenu, setShowListMenu] = useState(false);
  const [showMoreTabs, setShowMoreTabs] = useState(false);
  const [visibleTabCount, setVisibleTabCount] = useState(4);
  const [commentText, setCommentText] = useState("");
  const [comments, setComments] = useState<CommentItem[]>([]);
  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [noteDraft, setNoteDraft] = useState("");
  const [taskDraft, setTaskDraft] = useState("");
  const [emailSubject, setEmailSubject] = useState("");
  const [emailBody, setEmailBody] = useState("");

  const resizeStartRef = useRef({ x: 0, width: 440 });
  const moreTabsRef = useRef<HTMLDivElement | null>(null);
  const tabsContainerRef = useRef<HTMLDivElement | null>(null);
  const tabMeasureRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const moreTabsMeasureRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const noteInputRef = useRef<HTMLTextAreaElement | null>(null);
  const taskInputRef = useRef<HTMLInputElement | null>(null);
  const commentInputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    const storedPeople = readPeopleFromStorage();
    const availablePeople =
      storedPeople.length > 0 ? storedPeople : FALLBACK_PEOPLE;

    setPeople(availablePeople);

    const found =
      availablePeople.find((item) => item.id === personId) ||
      availablePeople.find((item) => item.redditUsername === personId) ||
      availablePeople[0] ||
      DEFAULT_PERSON;

    setPerson(normalizePerson(found));
  }, [personId]);

  useEffect(() => {
    const focus = new URLSearchParams(window.location.search).get("focus");

    if (focus === "notes") {
      setActiveTab("notes");
      setCommentsOpen(false);
      window.setTimeout(() => noteInputRef.current?.focus(), 80);
      return;
    }

    if (focus === "tasks") {
      setActiveTab("tasks");
      setCommentsOpen(false);
      window.setTimeout(() => taskInputRef.current?.focus(), 80);
      return;
    }

    if (focus === "comments") {
      setCommentsOpen(true);
      window.setTimeout(() => commentInputRef.current?.focus(), 80);
      return;
    }

    setActiveTab("overview");
    setCommentsOpen(false);
  }, [personId]);

  useEffect(() => {
    function handleOutsideMoreTabs(event: MouseEvent) {
      if (
        showMoreTabs &&
        moreTabsRef.current &&
        !moreTabsRef.current.contains(event.target as Node)
      ) {
        setShowMoreTabs(false);
      }
    }

    document.addEventListener("mousedown", handleOutsideMoreTabs);
    return () => {
      document.removeEventListener("mousedown", handleOutsideMoreTabs);
    };
  }, [showMoreTabs]);

  useEffect(() => {
    if (!resizingLeft) return;

    const handleMove = (event: MouseEvent) => {
      const nextWidth =
        resizeStartRef.current.width +
        (event.clientX - resizeStartRef.current.x);

      setLeftWidth(Math.max(360, Math.min(660, nextWidth)));
    };

    const handleUp = () => {
      setResizingLeft(false);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };

    window.addEventListener("mousemove", handleMove);
    window.addEventListener("mouseup", handleUp);

    return () => {
      window.removeEventListener("mousemove", handleMove);
      window.removeEventListener("mouseup", handleUp);
    };
  }, [resizingLeft]);

  const currentIndex = useMemo(
    () => Math.max(0, people.findIndex((item) => item.id === person.id)),
    [people, person.id],
  );

  const primaryList = person.lists[0] || "Press Outreach";

  const attributeDefinitions: Array<{
    field: EditableField;
    label: string;
    icon: React.ReactNode;
    placeholder: string;
    type?: "text" | "email" | "tel";
    link?: boolean;
    multiline?: boolean;
  }> = [
    {
      field: "displayName",
      label: "Name",
      icon: <UserRound className="h-[13px] w-[13px]" />,
      placeholder: "Set Name...",
    },
    {
      field: "email",
      label: "Email addresses",
      icon: <AtSign className="h-[13px] w-[13px]" />,
      placeholder: "Add email address...",
      type: "email",
      link: true,
    },
    {
      field: "description",
      label: "Description",
      icon: <AlignLeft className="h-[13px] w-[13px]" />,
      placeholder: "Set Description...",
      multiline: true,
    },
    {
      field: "company",
      label: "Company",
      icon: <Building2 className="h-[13px] w-[13px]" />,
      placeholder: "Set a value...",
    },
    {
      field: "jobTitle",
      label: "Job title",
      icon: <BriefcaseBusiness className="h-[13px] w-[13px]" />,
      placeholder: "Set Job title...",
    },
    {
      field: "phone",
      label: "Phone numbers",
      icon: <Phone className="h-[13px] w-[13px]" />,
      placeholder: "Set Phone numbers...",
      type: "tel",
    },
    {
      field: "location",
      label: "Primary location",
      icon: <MapPin className="h-[13px] w-[13px]" />,
      placeholder: "Set Primary location...",
    },
    {
      field: "angelList",
      label: "AngelList",
      icon: <Globe2 className="h-[13px] w-[13px]" />,
      placeholder: "Set AngelList...",
      link: true,
    },
    {
      field: "facebook",
      label: "Facebook",
      icon: <Facebook className="h-[13px] w-[13px]" />,
      placeholder: "Set Facebook...",
      link: true,
    },
    {
      field: "instagram",
      label: "Instagram",
      icon: <Instagram className="h-[13px] w-[13px]" />,
      placeholder: "Set Instagram...",
      link: true,
    },
    {
      field: "linkedin",
      label: "LinkedIn",
      icon: <Linkedin className="h-[13px] w-[13px]" />,
      placeholder: "Set LinkedIn...",
      link: true,
    },
    {
      field: "twitter",
      label: "Twitter",
      icon: <AtSign className="h-[13px] w-[13px]" />,
      placeholder: "Set Twitter...",
      link: true,
    },
    {
      field: "twitterFollowerCount",
      label: "Twitter follower count",
      icon: <Hash className="h-[13px] w-[13px]" />,
      placeholder: "Set Twitter follower count...",
    },
    {
      field: "associatedDeals",
      label: "Associated deals",
      icon: <UsersRound className="h-[13px] w-[13px]" />,
      placeholder: "Set a value...",
    },
    {
      field: "associatedUsers",
      label: "Associated users",
      icon: <UsersRound className="h-[13px] w-[13px]" />,
      placeholder: "Set a value...",
    },
  ];

  const filteredAttributes = attributeDefinitions.filter((attribute) =>
    attribute.label.toLowerCase().includes(attributeSearch.trim().toLowerCase()),
  );

  const tabs: Array<{
    id: MainTab;
    label: string;
    icon: React.ReactNode;
    count?: number | string;
  }> = [
    {
      id: "overview",
      label: "Overview",
      icon: <UsersRound className="h-[14px] w-[14px]" strokeWidth={1.8} />,
    },
    {
      id: "activity",
      label: "Activity",
      icon: <Activity className="h-[14px] w-[14px]" strokeWidth={1.8} />,
    },
    {
      id: "emails",
      label: "Emails",
      icon: <Mail className="h-[14px] w-[14px]" strokeWidth={1.8} />,
      count: person.email ? 1 : "–",
    },
    {
      id: "calls",
      label: "Calls",
      icon: <Phone className="h-[14px] w-[14px]" strokeWidth={1.8} />,
      count: 0,
    },
    {
      id: "company",
      label: "Company",
      icon: <Building2 className="h-[14px] w-[14px]" strokeWidth={1.8} />,
      count: person.company ? 1 : 0,
    },
    {
      id: "notes",
      label: "Notes",
      icon: <FileText className="h-[14px] w-[14px]" strokeWidth={1.8} />,
      count: notes.length,
    },
    {
      id: "tasks",
      label: "Tasks",
      icon: <CheckSquare className="h-[14px] w-[14px]" strokeWidth={1.8} />,
      count: tasks.length,
    },
    {
      id: "files",
      label: "Files",
      icon: <FileText className="h-[14px] w-[14px]" strokeWidth={1.8} />,
    },
  ];

  const visibleTabs = tabs.slice(0, visibleTabCount);
  const overflowTabs = tabs.slice(visibleTabCount);
  const overflowTabIsActive = overflowTabs.some(
    (tab) => tab.id === activeTab,
  );

  useLayoutEffect(() => {
    const container = tabsContainerRef.current;
    if (!container) return;

    let animationFrame = 0;

    const calculateVisibleTabs = () => {
      cancelAnimationFrame(animationFrame);
      animationFrame = requestAnimationFrame(() => {
        const availableWidth = container.clientWidth;
        const tabWidths = tabs.map((_, index) =>
          tabMeasureRefs.current[index]?.getBoundingClientRect().width || 0,
        );

        if (availableWidth <= 0 || tabWidths.some((width) => width <= 0)) {
          return;
        }

        const gap = 2;
        const allTabsWidth =
          tabWidths.reduce((total, width) => total + width, 0) +
          gap * Math.max(0, tabWidths.length - 1);

        if (allTabsWidth <= availableWidth) {
          setVisibleTabCount(tabs.length);
          setShowMoreTabs(false);
          return;
        }

        let usedWidth = 0;
        let nextVisibleCount = 0;

        for (let index = 0; index < tabWidths.length - 1; index += 1) {
          const candidateVisibleCount = index + 1;
          const overflowCount = tabs.length - candidateVisibleCount;
          const nextTabWidth =
            usedWidth + (nextVisibleCount > 0 ? gap : 0) + tabWidths[index];
          const moreButtonWidth =
            moreTabsMeasureRefs.current[overflowCount]?.getBoundingClientRect()
              .width || 88;
          const widthWithOverflowButton =
            nextTabWidth + gap + moreButtonWidth;

          if (widthWithOverflowButton > availableWidth) break;

          usedWidth = nextTabWidth;
          nextVisibleCount = candidateVisibleCount;
        }

        setVisibleTabCount(
          Math.max(1, Math.min(nextVisibleCount, tabs.length - 1)),
        );
      });
    };

    calculateVisibleTabs();

    const resizeObserver = new ResizeObserver(calculateVisibleTabs);
    resizeObserver.observe(container);

    document.fonts?.ready.then(calculateVisibleTabs).catch(() => undefined);

    return () => {
      cancelAnimationFrame(animationFrame);
      resizeObserver.disconnect();
    };
  }, [
    commentsOpen,
    leftWidth,
    notes.length,
    person.email,
    person.company,
    tasks.length,
    tabs.length,
  ]);

  function selectTab(tabId: MainTab) {
    setCommentsOpen(false);
    setActiveTab(tabId);
    setShowMoreTabs(false);
    window.history.replaceState(
      null,
      "",
      `/records/people/${encodeURIComponent(person.id)}`,
    );
  }

  function saveField(field: EditableField, value: string) {
    setPerson((current) => {
      const next = { ...current, [field]: value };

      setPeople((allPeople) => {
        const updated = allPeople.map((item) =>
          item.id === current.id ? next : item,
        );

        try {
          window.localStorage.setItem(
            PEOPLE_STORAGE_KEY,
            JSON.stringify(updated),
          );
        } catch {
          // Keep the local UI editable if storage is unavailable.
        }

        return updated;
      });

      return next;
    });
  }

  function navigateRecord(direction: -1 | 1) {
    if (people.length === 0) return;

    const nextIndex =
      (currentIndex + direction + people.length) % people.length;
    const nextPerson = people[nextIndex];

    router.push(`/records/people/${encodeURIComponent(nextPerson.id)}`);
  }

  function focusSection(section: "notes" | "tasks" | "comments") {
    const nextUrl = `/records/people/${encodeURIComponent(
      person.id,
    )}?focus=${section}`;

    window.history.replaceState(null, "", nextUrl);

    if (section === "comments") {
      setCommentsOpen(true);
      window.setTimeout(() => commentInputRef.current?.focus(), 80);
      return;
    }

    setCommentsOpen(false);
    setActiveTab(section);
    window.setTimeout(() => {
      if (section === "notes") noteInputRef.current?.focus();
      if (section === "tasks") taskInputRef.current?.focus();
    }, 80);
  }

  function addList(listName: string) {
    setPerson((current) => {
      if (current.lists.includes(listName)) return current;
      const next = { ...current, lists: [...current.lists, listName] };

      setPeople((allPeople) =>
        allPeople.map((item) => (item.id === current.id ? next : item)),
      );

      return next;
    });

    setShowListMenu(false);
  }

  function submitNote() {
    const value = noteDraft.trim();
    if (!value) return;

    setNotes((current) => [
      {
        id: `note-${Date.now()}`,
        text: value,
        timestamp: "Just now",
      },
      ...current,
    ]);
    setNoteDraft("");
    window.setTimeout(() => noteInputRef.current?.focus(), 0);
  }

  function submitTask() {
    const value = taskDraft.trim();
    if (!value) return;

    setTasks((current) => [
      {
        id: `task-${Date.now()}`,
        title: value,
        completed: false,
        timestamp: "Just now",
      },
      ...current,
    ]);
    setTaskDraft("");
    window.setTimeout(() => taskInputRef.current?.focus(), 0);
  }

  function submitComment() {
    const value = commentText.trim();
    if (!value) return;

    setComments((current) => [
      ...current,
      {
        id: `comment-${Date.now()}`,
        text: value,
        timestamp: "Just now",
      },
    ]);
    setCommentText("");
  }

  function sendEmail() {
    setShowComposeModal(false);
    setEmailSubject("");
    setEmailBody("");
  }

  return (
    <main
      className="flex h-[100dvh] min-h-0 w-full min-w-0 flex-col overflow-hidden bg-[#f6f7f7] text-[#101112]"
      style={{
        fontFamily:
          "Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
      }}
    >
      <div
        className="ml-[6px] mt-[1px] flex h-[calc(100%-2px)] max-w-[calc(100%-7px)] min-h-0 flex-1 flex-col overflow-hidden bg-white"
        style={{
          borderTopLeftRadius: "12px",
          borderBottomLeftRadius: "12px",
        }}
      >
        <header className="flex h-[44px] shrink-0 items-center justify-between border-b border-[#ececef] bg-white px-[10px]">
          <div className="flex min-w-0 items-center gap-[6px]">
            <button
              ref={(node) => forceRadius(node, "7px")}
              type="button"
              aria-label="Close record"
              onClick={() => router.push("/records/people")}
              className="flex h-[28px] w-[28px] items-center justify-center text-[#65676b] hover:bg-[#f6f7f7]"
              style={roundedStyle(7)}
            >
              <X className="h-[14px] w-[14px]" strokeWidth={1.8} />
            </button>

            <div className="flex items-center gap-[3px]">
              <button
                ref={(node) => forceRadius(node, "7px")}
                type="button"
                aria-label="Previous person"
                onClick={() => navigateRecord(-1)}
                className="flex h-[28px] w-[28px] items-center justify-center border border-[#ececef] bg-white text-[#77797d] hover:bg-[#f6f7f7]"
                style={roundedStyle(7)}
              >
                <ChevronLeft className="h-[14px] w-[14px]" strokeWidth={1.8} />
              </button>
              <button
                ref={(node) => forceRadius(node, "7px")}
                type="button"
                aria-label="Next person"
                onClick={() => navigateRecord(1)}
                className="flex h-[28px] w-[28px] items-center justify-center border border-[#ececef] bg-white text-[#77797d] hover:bg-[#f6f7f7]"
                style={roundedStyle(7)}
              >
                <ChevronRight className="h-[14px] w-[14px]" strokeWidth={1.8} />
              </button>
            </div>

            <span className="ml-[3px] truncate text-[12px] text-[#65676b]">
              {currentIndex + 1} of {people.length} in All People
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-[4px]">
            <span
              ref={(node) => forceRadius(node, "9999px")}
              className="mr-[4px] flex h-[20px] w-[20px] items-center justify-center bg-[#9b69ff] text-[10px] font-[650] text-white"
              style={{ borderRadius: "9999px" }}
            >
              E
            </span>

            <button
              ref={(node) => forceRadius(node, "7px")}
              type="button"
              aria-label="Comments"
              onClick={() => setCommentsOpen((current) => !current)}
              className={[
                "flex h-[28px] w-[28px] items-center justify-center text-[#65676b] hover:bg-[#f6f7f7]",
                commentsOpen ? "bg-[#f6f7f7]" : "",
              ].join(" ")}
              style={roundedStyle(7)}
            >
              <MessageCircle className="h-[14px] w-[14px]" strokeWidth={1.8} />
            </button>

            <button
              ref={(node) => forceRadius(node, "7px")}
              type="button"
              aria-label="Help"
              className="flex h-[28px] w-[28px] items-center justify-center text-[#65676b] hover:bg-[#f6f7f7]"
              style={roundedStyle(7)}
            >
              <CircleHelp className="h-[14px] w-[14px]" strokeWidth={1.8} />
            </button>

            <button
              ref={(node) => forceRadius(node, "7px")}
              type="button"
              aria-label="More options"
              className="flex h-[28px] w-[28px] items-center justify-center text-[#65676b] hover:bg-[#f6f7f7]"
              style={roundedStyle(7)}
            >
              <MoreHorizontal className="h-[14px] w-[14px]" strokeWidth={1.8} />
            </button>

            <TextButton>
              <Sparkles className="h-[14px] w-[14px]" strokeWidth={1.8} />
              Ask Bantico
            </TextButton>
          </div>
        </header>

        <div className="flex min-h-0 flex-1 overflow-hidden">
          <aside
            className="relative flex min-h-0 shrink-0 flex-col border-r border-[#ececef] bg-white"
            style={{ width: leftWidth }}
          >
            <div className="relative shrink-0 border-b border-[#ececef] px-[12px] py-[11px]">
              <div className="flex min-w-0 items-center justify-between gap-[10px]">
                <div className="flex min-w-0 items-center gap-[10px]">
                  <PersonAvatar size={32} />
                  <button
                    type="button"
                    onClick={() => setEditingField("displayName")}
                    className="min-w-0 truncate text-left text-[14px] font-[600] text-[#25272b]"
                  >
                    {person.displayName || "Unnamed Person"}
                  </button>
                </div>

                <div className="flex shrink-0 items-center gap-[2px]">
                  <button
                    ref={(node) => forceRadius(node, "7px")}
                    type="button"
                    aria-label="Edit person"
                    onClick={() => setEditingField("displayName")}
                    className="flex h-[28px] w-[28px] items-center justify-center text-[#65676b] hover:bg-[#f6f7f7]"
                    style={roundedStyle(7)}
                  >
                    <Pencil className="h-[14px] w-[14px]" strokeWidth={1.8} />
                  </button>

                  <button
                    ref={(node) => forceRadius(node, "7px")}
                    type="button"
                    aria-label={
                      favorite ? "Remove from favorites" : "Add to favorites"
                    }
                    onClick={() => setFavorite((current) => !current)}
                    className={[
                      "flex h-[28px] w-[28px] items-center justify-center hover:bg-[#f6f7f7]",
                      favorite ? "text-[#f5a300]" : "text-[#65676b]",
                    ].join(" ")}
                    style={roundedStyle(7)}
                  >
                    <Star
                      className="h-[14px] w-[14px]"
                      strokeWidth={1.7}
                      fill={favorite ? "currentColor" : "none"}
                    />
                  </button>
                </div>
              </div>

              <div className="mt-[10px] flex items-center gap-[6px]">
                <TextButton onClick={() => setShowComposeModal(true)}>
                  <Mail className="h-[14px] w-[14px]" strokeWidth={1.8} />
                  Compose email
                </TextButton>

                <TextButton onClick={() => setShowListMenu((current) => !current)}>
                  <ListPlus className="h-[14px] w-[14px]" strokeWidth={1.8} />
                  Add to list
                </TextButton>

                <IconButton label="Add note" onClick={() => focusSection("notes")}>
                  <FileText className="h-[14px] w-[14px]" strokeWidth={1.8} />
                </IconButton>

                <IconButton label="Share person">
                  <Share2 className="h-[14px] w-[14px]" strokeWidth={1.8} />
                </IconButton>

                <IconButton
                  label="Create task"
                  onClick={() => focusSection("tasks")}
                >
                  <CheckSquare className="h-[14px] w-[14px]" strokeWidth={1.8} />
                </IconButton>

                <IconButton label="Run workflow">
                  <Send className="h-[14px] w-[14px]" strokeWidth={1.8} />
                </IconButton>
              </div>

              {showListMenu ? (
                <div
                  ref={(node) => forceRadius(node, "10px")}
                  className="absolute left-[12px] top-[106px] z-50 w-[250px] border border-black/[0.08] bg-white p-[6px] shadow-[0_12px_34px_rgba(28,40,64,0.16)]"
                  style={roundedStyle(10)}
                >
                  <div className="px-[7px] py-[6px] text-[12px] font-[550] text-[#8a8c90]">
                    Add to list
                  </div>

                  {[
                    "Shopify customer CRM",
                    "CRM replacement prospects",
                    "Press Outreach",
                  ].map((listName) => {
                    const selected = person.lists.includes(listName);

                    return (
                      <button
                        ref={(node) => forceRadius(node, "7px")}
                        key={listName}
                        type="button"
                        onClick={() => addList(listName)}
                        className="flex h-[34px] w-full items-center justify-between gap-[8px] px-[7px] text-left text-[13px] text-[#303236] hover:bg-[#f6f7f7]"
                        style={roundedStyle(7)}
                      >
                        <span className="truncate">{listName}</span>
                        {selected ? (
                          <Check
                            className="h-[13px] w-[13px] text-[#266df0]"
                            strokeWidth={2}
                          />
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto">
              {!expandedAttributes ? (
                <>
                  <section className="border-b border-[#ececef] pb-[10px]">
                    <div className="flex h-[38px] items-center px-[12px]">
                      <button
                        type="button"
                        className="flex items-center gap-[4px] text-[12px] font-[550] text-[#4c4e52]"
                      >
                        Record Details
                        <ChevronDown className="h-[12px] w-[12px] text-[#8c8e92]" />
                      </button>
                    </div>

                    {attributeDefinitions.slice(0, 5).map((attribute) => (
                      <DetailRow
                        key={attribute.field}
                        icon={attribute.icon}
                        label={attribute.label}
                        compact
                      >
                        <EditableValue
                          value={String(person[attribute.field] || "")}
                          placeholder={attribute.placeholder}
                          field={attribute.field}
                          editingField={editingField}
                          setEditingField={setEditingField}
                          onSave={saveField}
                          type={attribute.type}
                          multiline={attribute.multiline}
                          link={attribute.link}
                        />
                      </DetailRow>
                    ))}

                    <div className="px-[12px] pt-[3px]">
                      <button
                        type="button"
                        onClick={() => {
                          setExpandedAttributes(true);
                          setAttributeSearch("");
                        }}
                        className="h-[26px] px-[4px] text-[12px] font-[500] text-[#65676b] hover:text-[#303236]"
                      >
                        View all values
                      </button>
                    </div>
                  </section>

                  <section className="pb-[16px]">
                    <div className="flex h-[40px] items-center justify-between px-[12px]">
                      <button
                        type="button"
                        className="flex items-center gap-[4px] text-[12px] font-[550] text-[#4c4e52]"
                      >
                        Lists {person.lists.length || 1}
                        <ChevronDown className="h-[12px] w-[12px] text-[#8c8e92]" />
                      </button>

                      <div className="flex items-center gap-[2px]">
                        <button
                          ref={(node) => forceRadius(node, "6px")}
                          type="button"
                          aria-label="List settings"
                          className="flex h-[24px] w-[24px] items-center justify-center text-[#77797d] hover:bg-[#f6f7f7]"
                          style={roundedStyle(6)}
                        >
                          <Workflow className="h-[13px] w-[13px]" strokeWidth={1.8} />
                        </button>
                        <button
                          ref={(node) => forceRadius(node, "6px")}
                          type="button"
                          aria-label="Add list"
                          onClick={() => setShowListMenu(true)}
                          className="flex h-[24px] w-[24px] items-center justify-center text-[#77797d] hover:bg-[#f6f7f7]"
                          style={roundedStyle(6)}
                        >
                          <Plus className="h-[13px] w-[13px]" strokeWidth={1.8} />
                        </button>
                      </div>
                    </div>

                    <div className="px-[12px]">
                      <div
                        ref={(node) => forceRadius(node, "10px")}
                        className="overflow-hidden border border-[#e5e6e8] bg-white"
                        style={roundedStyle(10)}
                      >
                        <div className="flex h-[50px] items-center justify-between gap-[10px] border-b border-[#ececef] px-[14px]">
                          <button
                            ref={(node) => forceRadius(node, "6px")}
                            type="button"
                            onClick={() =>
                              router.push(
                                `/lists?list=${encodeURIComponent(primaryList)}`,
                              )
                            }
                            className="-ml-[6px] flex h-[30px] min-w-0 items-center gap-[6px] px-[6px] text-left text-[13px] font-[550] text-[#303236] transition-colors hover:bg-[#f1f2f3]"
                            style={roundedStyle(6)}
                          >
                            <Pencil
                              className="h-[13px] w-[13px] shrink-0"
                              strokeWidth={1.85}
                            />
                            <span className="truncate underline decoration-[#c9cace] decoration-[1px] underline-offset-[3px]">
                              {primaryList}
                            </span>
                          </button>
                          <span className="shrink-0 text-[11px] text-[#8b8d91]">
                            2 days ago
                          </span>
                        </div>

                        {[
                          ["Outreach type", "Set Outreach type..."],
                          ["Outreach topic", "Set Outreach topic..."],
                          ["Priority", "Set Priority..."],
                        ].map(([label, placeholder]) => (
                          <div
                            key={label}
                            className="grid min-h-[39px] grid-cols-[126px_minmax(0,1fr)] items-center gap-[10px] px-[14px]"
                          >
                            <div className="flex items-center gap-[7px] text-[12px] text-[#66686c]">
                              <span
                                ref={(node) => forceRadius(node, "4px")}
                                className="flex h-[13px] w-[13px] items-center justify-center border border-[#bfc1c5] text-[#8a8c90]"
                                style={roundedStyle(4)}
                              >
                                <span className="h-[3px] w-[3px] bg-[#8a8c90]" />
                              </span>
                              {label}
                            </div>
                            <button
                              ref={(node) => forceRadius(node, "6px")}
                              type="button"
                              className="min-w-0 truncate px-[6px] py-[5px] text-left text-[13px] text-[#989a9e] hover:bg-[#f6f7f7]"
                              style={roundedStyle(6)}
                            >
                              {placeholder}
                            </button>
                          </div>
                        ))}

                        <button
                          type="button"
                          className="h-[38px] px-[14px] text-[12px] font-[500] text-[#65676b] hover:text-[#303236]"
                        >
                          Show more
                        </button>
                      </div>
                    </div>
                  </section>
                </>
              ) : (
                <section className="pb-[14px]">
                  <div className="flex h-[42px] items-center gap-[6px] border-b border-[#ececef] px-[12px]">
                    <button
                      ref={(node) => forceRadius(node, "6px")}
                      type="button"
                      aria-label="Back to record details"
                      onClick={() => {
                        setExpandedAttributes(false);
                        setAttributeSearch("");
                      }}
                      className="flex h-[26px] w-[26px] items-center justify-center text-[#77797d] hover:bg-[#f6f7f7]"
                      style={roundedStyle(6)}
                    >
                      <ChevronLeft className="h-[13px] w-[13px]" strokeWidth={1.8} />
                    </button>

                    <div className="flex min-w-0 flex-1 items-center gap-[7px]">
                      <Search className="h-[13px] w-[13px] shrink-0 text-[#9a9ca0]" />
                      <input
                        autoFocus
                        value={attributeSearch}
                        onChange={(event) => setAttributeSearch(event.target.value)}
                        placeholder="Search attributes..."
                        className="h-[30px] min-w-0 flex-1 bg-transparent text-[13px] text-[#303236] outline-none placeholder:text-[#9a9ca0]"
                      />
                    </div>
                  </div>

                  <div className="py-[7px]">
                    {filteredAttributes.map((attribute) => (
                      <DetailRow
                        key={attribute.field}
                        icon={attribute.icon}
                        label={attribute.label}
                        compact
                      >
                        <EditableValue
                          value={String(person[attribute.field] || "")}
                          placeholder={attribute.placeholder}
                          field={attribute.field}
                          editingField={editingField}
                          setEditingField={setEditingField}
                          onSave={saveField}
                          type={attribute.type}
                          multiline={attribute.multiline}
                          link={attribute.link}
                        />
                      </DetailRow>
                    ))}

                    {filteredAttributes.length === 0 ? (
                      <div className="px-[16px] py-[24px] text-center text-[13px] text-[#8d8f93]">
                        No matching attributes
                      </div>
                    ) : null}
                  </div>
                </section>
              )}
            </div>

            <div
              role="separator"
              aria-orientation="vertical"
              onMouseDown={(event) => {
                event.preventDefault();
                resizeStartRef.current = {
                  x: event.clientX,
                  width: leftWidth,
                };
                setResizingLeft(true);
                document.body.style.cursor = "col-resize";
                document.body.style.userSelect = "none";
              }}
              className="absolute -right-[5px] top-0 z-50 h-full w-[10px] cursor-col-resize"
            >
              <span
                className={[
                  "absolute bottom-0 left-[4px] top-0 w-px",
                  resizingLeft ? "bg-[#266df0]" : "bg-transparent",
                ].join(" ")}
              />
            </div>
          </aside>

          <section className="flex min-h-0 min-w-0 flex-1 flex-col bg-white">
            <div className="relative flex h-[44px] shrink-0 items-end border-b border-[#ececef] px-[10px]">
              <div
                ref={tabsContainerRef}
                className="flex min-w-0 flex-1 items-center gap-[2px] overflow-visible whitespace-nowrap"
              >
                {visibleTabs.map((tab) => {
                  const active = activeTab === tab.id;

                  return (
                    <button
                      ref={(node) => forceRadius(node, "7px")}
                      key={tab.id}
                      type="button"
                      onClick={() => selectTab(tab.id)}
                      className={[
                        "relative mb-[5px] flex h-[30px] shrink-0 items-center gap-[6px] px-[9px] text-[13px] transition-colors",
                        active
                          ? "border border-[#e2e3e6] bg-[#f7f7f8] font-[550] text-[#303236]"
                          : "border border-transparent text-[#65676b] hover:bg-[#f6f7f7]",
                      ].join(" ")}
                      style={roundedStyle(7)}
                    >
                      {tab.icon}
                      {tab.label}

                      {tab.count !== undefined ? (
                        <span className="text-[11px] text-[#8a8c90]">
                          {tab.count}
                        </span>
                      ) : null}

                      {active ? (
                        <span className="absolute -bottom-[6px] left-[7px] right-[7px] h-[2px] bg-[#303236]" />
                      ) : null}
                    </button>
                  );
                })}

                {overflowTabs.length > 0 ? (
                  <div ref={moreTabsRef} className="relative mb-[5px] shrink-0">
                  <button
                    ref={(node) => forceRadius(node, "7px")}
                    type="button"
                    aria-haspopup="menu"
                    aria-expanded={showMoreTabs}
                    onClick={() => setShowMoreTabs((current) => !current)}
                    className={[
                      "relative flex h-[30px] items-center gap-[5px] border px-[9px] text-[13px] transition-colors",
                      overflowTabIsActive || showMoreTabs
                        ? "border-[#e2e3e6] bg-[#f7f7f8] font-[550] text-[#303236]"
                        : "border-transparent text-[#65676b] hover:bg-[#f6f7f7]",
                    ].join(" ")}
                    style={roundedStyle(7)}
                  >
                    <span>+{overflowTabs.length} more</span>
                    <ChevronDown
                      className={[
                        "h-[12px] w-[12px] transition-transform",
                        showMoreTabs ? "rotate-180" : "",
                      ].join(" ")}
                      strokeWidth={1.8}
                    />

                    {overflowTabIsActive ? (
                      <span className="absolute -bottom-[6px] left-[7px] right-[7px] h-[2px] bg-[#303236]" />
                    ) : null}
                  </button>

                  {showMoreTabs ? (
                    <div
                      role="menu"
                      ref={(node) => forceRadius(node, "10px")}
                      className="absolute right-0 top-[36px] z-[100] min-w-[190px] border border-black/[0.08] bg-white p-[5px] shadow-[0_12px_34px_rgba(28,40,64,0.16)]"
                      style={roundedStyle(10)}
                    >
                      {overflowTabs.map((tab) => {
                        const active = activeTab === tab.id;

                        return (
                          <button
                            ref={(node) => forceRadius(node, "7px")}
                            key={tab.id}
                            type="button"
                            role="menuitem"
                            onClick={() => selectTab(tab.id)}
                            className={[
                              "flex h-[34px] w-full items-center gap-[8px] px-[8px] text-left text-[13px] transition-colors",
                              active
                                ? "bg-[#f1f2f3] font-[550] text-[#303236]"
                                : "text-[#45474b] hover:bg-[#f6f7f7]",
                            ].join(" ")}
                            style={roundedStyle(7)}
                          >
                            <span className="shrink-0 text-[#73757a]">
                              {tab.icon}
                            </span>
                            <span className="min-w-0 flex-1 truncate">
                              {tab.label}
                            </span>
                            {tab.count !== undefined ? (
                              <span className="shrink-0 text-[11px] text-[#8a8c90]">
                                {tab.count}
                              </span>
                            ) : null}
                          </button>
                        );
                      })}
                    </div>
                  ) : null}
                  </div>
                ) : null}
              </div>

              <div
                aria-hidden="true"
                className="pointer-events-none invisible absolute left-[10px] top-0 flex items-center gap-[2px] whitespace-nowrap"
              >
                {tabs.map((tab, index) => (
                  <button
                    key={`measure-${tab.id}`}
                    ref={(node) => {
                      tabMeasureRefs.current[index] = node;
                    }}
                    type="button"
                    tabIndex={-1}
                    className="flex h-[30px] shrink-0 items-center gap-[6px] border border-transparent px-[9px] text-[13px]"
                    style={roundedStyle(7)}
                  >
                    {tab.icon}
                    <span>{tab.label}</span>
                    {tab.count !== undefined ? (
                      <span className="text-[11px]">{tab.count}</span>
                    ) : null}
                  </button>
                ))}

                {Array.from({ length: tabs.length }, (_, index) => {
                  const count = index + 1;

                  return (
                    <button
                      key={`measure-more-${count}`}
                      ref={(node) => {
                        moreTabsMeasureRefs.current[count] = node;
                      }}
                      type="button"
                      tabIndex={-1}
                      className="flex h-[30px] shrink-0 items-center gap-[5px] border border-transparent px-[9px] text-[13px]"
                      style={roundedStyle(7)}
                    >
                      <span>+{count} more</span>
                      <ChevronDown
                        className="h-[12px] w-[12px]"
                        strokeWidth={1.8}
                      />
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto bg-white">
              {activeTab === "overview" ? (
                <div className="w-full px-[18px] pb-[40px] pt-[18px]">
                  <section>
                    <div className="mb-[10px] text-[13px] font-[550] text-[#4a4c50]">
                      Highlights
                    </div>

                    <div className="grid grid-cols-3 gap-[8px]">
                     <HighlightCard
                        title="Connection strength"
                        icon={<Zap className="h-[14px] w-[14px]" strokeWidth={1.8} />}
                        >
                        <div className="flex min-w-0 flex-col gap-[2px]">
                            <div className="flex min-w-0 items-center gap-[7px]">
                            <span
                                ref={(node) => {
                                node?.style.setProperty(
                                    "border-radius",
                                    "9999px",
                                    "important",
                                );
                                }}
                                className="block h-[8px] w-[8px] shrink-0"
                                style={{
                                minWidth: "8px",
                                minHeight: "8px",
                                borderRadius: "9999px",
                                backgroundColor: strengthColor(
                                    person.connectionStrength,
                                ),
                                }}
                            />

                            <span className="truncate font-[550] text-[#303236]">
                                {person.connectionStrength}
                            </span>
                            </div>

                            <div className="truncate pl-[15px] text-[11px] text-[#85878b]">
                            {person.owner}
                            </div>
                        </div>
                        </HighlightCard>

                      <HighlightCard
                        title="Next calendar interaction"
                        icon={
                          <CalendarDays
                            className="h-[14px] w-[14px]"
                            strokeWidth={1.8}
                          />
                        }
                      >
                        <MutedValue>No interaction</MutedValue>
                      </HighlightCard>

                      <HighlightCard
                        title="Company"
                        icon={
                          <Building2
                            className="h-[14px] w-[14px]"
                            strokeWidth={1.8}
                          />
                        }
                      >
                        {person.company || <MutedValue>No Company</MutedValue>}
                      </HighlightCard>

                      <HighlightCard
                        title="Email addresses"
                        icon={<AtSign className="h-[14px] w-[14px]" strokeWidth={1.8} />}
                      >
                        {person.email ? (
                          <a
                            href={`mailto:${person.email}`}
                            className="block truncate text-[#266df0]"
                          >
                            {person.email}
                          </a>
                        ) : (
                          <MutedValue>No email addresses</MutedValue>
                        )}
                      </HighlightCard>

                      <HighlightCard
                        title="Phone numbers"
                        icon={<Phone className="h-[14px] w-[14px]" strokeWidth={1.8} />}
                      >
                        {person.phone || <MutedValue>No phone numbers</MutedValue>}
                      </HighlightCard>

                      <HighlightCard
                        title="Primary location"
                        icon={<MapPin className="h-[14px] w-[14px]" strokeWidth={1.8} />}
                      >
                        {person.location || (
                          <MutedValue>No Primary location</MutedValue>
                        )}
                      </HighlightCard>
                    </div>
                  </section>

                  <section className="mt-[28px]">
                    <div className="mb-[9px] flex items-center justify-between">
                      <div className="text-[13px] font-[550] text-[#4a4c50]">
                        Activity
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveTab("activity")}
                        className="px-[4px] text-[12px] font-[500] text-[#686a6e] hover:text-[#303236]"
                      >
                        View all
                      </button>
                    </div>

                    <div
                      ref={(node) => forceRadius(node, "10px")}
                      className="overflow-hidden border border-[#e5e6e8] bg-white"
                      style={roundedStyle(10)}
                    >
                      {[
                        {
                          id: "activity-1",
                          text: (
                            <>
                              <span className="font-[550] text-[#404246]">
                                {person.owner}
                              </span>{" "}
                              changed{" "}
                              <InlineAttributeButton
                                onClick={() => setExpandedAttributes(true)}
                              >
                                Status
                              </InlineAttributeButton>{" "}
                              to{" "}
                              <InlineStatusButton
                                label="Contacted"
                                color="#ff6b1a"
                                onClick={() => setExpandedAttributes(true)}
                              />{" "}
                              in{" "}
                              <InlineListButton
                                listName={primaryList}
                                onClick={() =>
                                  router.push(
                                    `/lists?list=${encodeURIComponent(primaryList)}`,
                                  )
                                }
                              />
                            </>
                          ),
                        },
                        {
                          id: "activity-2",
                          text: (
                            <>
                              <span className="font-[550] text-[#404246]">
                                {person.owner}
                              </span>{" "}
                              added Person to{" "}
                              <InlineListButton
                                listName={primaryList}
                                onClick={() =>
                                  router.push(
                                    `/lists?list=${encodeURIComponent(primaryList)}`,
                                  )
                                }
                              />
                            </>
                          ),
                        },
                        {
                          id: "activity-3",
                          text: (
                            <>
                              <span className="font-[550] text-[#404246]">
                                {person.owner}
                              </span>{" "}
                              changed{" "}
                              <InlineAttributeButton
                                onClick={() => setExpandedAttributes(true)}
                              >
                                Status
                              </InlineAttributeButton>{" "}
                              to{" "}
                              <InlineStatusButton
                                label="To contact"
                                color="#a2a4a7"
                                onClick={() => setExpandedAttributes(true)}
                              />{" "}
                              in{" "}
                              <InlineListButton
                                listName={primaryList}
                                onClick={() =>
                                  router.push(
                                    `/lists?list=${encodeURIComponent(primaryList)}`,
                                  )
                                }
                              />
                            </>
                          ),
                        },
                      ].map((item, index) => (
                        <div
                          key={item.id}
                          className={[
                            "grid min-h-[48px] grid-cols-[22px_minmax(0,1fr)_90px] items-start gap-[10px] px-[12px] py-[9px] text-[12px]",
                            index > 0 ? "border-t border-[#ececef]" : "",
                          ].join(" ")}
                        >
                          <span
                            ref={(node) => forceRadius(node, "9999px")}
                            className="flex h-[18px] w-[18px] items-center justify-center bg-[#9b69ff] text-[9px] font-[650] text-white"
                            style={{ borderRadius: "9999px" }}
                          >
                            E
                          </span>
                          <div className="min-w-0 leading-[22px] text-[#5a5c60]">
                            {item.text}
                          </div>
                          <div className="pt-[2px] text-right text-[11px] text-[#8a8c90]">
                            2 days ago
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                </div>
              ) : null}

              {activeTab === "activity" ? (
                <div className="mx-auto w-full max-w-[980px] px-[18px] pb-[40px] pt-[18px]">
                  <div className="mb-[12px] text-[14px] font-[600] text-[#303236]">
                    Activity
                  </div>

                  <div
                    ref={(node) => forceRadius(node, "10px")}
                    className="overflow-hidden border border-[#e5e6e8] bg-white"
                    style={roundedStyle(10)}
                  >
                    {[
                      "Person was added to Bantico",
                      `Person was added to ${primaryList}`,
                      "Contact status was updated",
                    ].map((label, index) => (
                      <div
                        key={label}
                        className={[
                          "flex min-h-[46px] items-center gap-[9px] px-[12px] text-[13px] text-[#55575b]",
                          index > 0 ? "border-t border-[#ececef]" : "",
                        ].join(" ")}
                      >
                        <span
                          ref={(node) => forceRadius(node, "9999px")}
                          className="flex h-[20px] w-[20px] items-center justify-center bg-[#9b69ff] text-[9px] font-[650] text-white"
                          style={{ borderRadius: "9999px" }}
                        >
                          E
                        </span>
                        <span className="min-w-0 flex-1 truncate">{label}</span>
                        <span className="text-[11px] text-[#8a8c90]">
                          2 days ago
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              {activeTab === "emails" ? (
                <div className="mx-auto w-full max-w-[980px] px-[18px] pb-[40px] pt-[18px]">
                  <div className="mb-[12px] flex items-center justify-between">
                    <div className="text-[14px] font-[600] text-[#303236]">
                      Emails
                    </div>
                    <TextButton onClick={() => setShowComposeModal(true)}>
                      <Mail className="h-[14px] w-[14px]" strokeWidth={1.8} />
                      Compose email
                    </TextButton>
                  </div>

                  <div
                    ref={(node) => forceRadius(node, "10px")}
                    className="overflow-hidden border border-[#e5e6e8] bg-white"
                    style={roundedStyle(10)}
                  >
                    {person.email ? (
                      <button
                        type="button"
                        className="flex min-h-[54px] w-full items-center gap-[10px] px-[12px] text-left hover:bg-[#f8f8f9]"
                      >
                        <PersonAvatar size={22} />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[13px] font-[550] text-[#303236]">
                            Introduction
                          </div>
                          <div className="mt-[2px] truncate text-[12px] text-[#85878b]">
                            A quick introduction and overview of Bantico.
                          </div>
                        </div>
                        <span className="text-[11px] text-[#8a8c90]">
                          22 hours ago
                        </span>
                      </button>
                    ) : (
                      <div className="px-[14px] py-[34px] text-center text-[13px] text-[#8d8f93]">
                        No email address has been captured
                      </div>
                    )}
                  </div>
                </div>
              ) : null}

              {activeTab === "calls" ? (
                <div className="flex h-full items-center justify-center text-center">
                  <div>
                    <Phone className="mx-auto h-[22px] w-[22px] text-[#a2a4a7]" />
                    <div className="mt-[8px] text-[13px] font-[550] text-[#65676b]">
                      No calls
                    </div>
                  </div>
                </div>
              ) : null}

              {activeTab === "company" ? (
                <div className="mx-auto w-full max-w-[760px] px-[18px] pt-[18px]">
                  <div
                    ref={(node) => forceRadius(node, "10px")}
                    className="border border-[#e5e6e8] bg-white p-[14px]"
                    style={roundedStyle(10)}
                  >
                    <div className="text-[12px] text-[#77797d]">Company</div>
                    <div className="mt-[8px] text-[14px] font-[550] text-[#303236]">
                      {person.company || "No Company"}
                    </div>
                  </div>
                </div>
              ) : null}

              {activeTab === "notes" ? (
                <div className="mx-auto w-full max-w-[900px] px-[18px] pb-[40px] pt-[18px]">
                  <div className="mb-[12px] text-[14px] font-[600] text-[#303236]">
                    Notes
                  </div>

                  <div
                    ref={(node) => forceRadius(node, "10px")}
                    className="overflow-hidden border border-[#dfe0e3] bg-white focus-within:border-[#80acff] focus-within:ring-2 focus-within:ring-[#266df01a]"
                    style={roundedStyle(10)}
                  >
                    <textarea
                      ref={noteInputRef}
                      value={noteDraft}
                      onChange={(event) => setNoteDraft(event.target.value)}
                      rows={5}
                      placeholder="Write a note..."
                      className="w-full resize-none px-[12px] py-[11px] text-[13px] leading-[20px] text-[#303236] outline-none placeholder:text-[#a0a2a6]"
                    />
                    <div className="flex h-[42px] items-center justify-end border-t border-[#ececef] px-[9px]">
                      <TextButton
                        primary
                        disabled={!noteDraft.trim()}
                        onClick={submitNote}
                      >
                        Add note
                      </TextButton>
                    </div>
                  </div>

                  <div className="mt-[12px] space-y-[8px]">
                    {notes.map((note) => (
                      <div
                        ref={(node) => forceRadius(node, "10px")}
                        key={note.id}
                        className="border border-[#e5e6e8] bg-white p-[12px]"
                        style={roundedStyle(10)}
                      >
                        <div className="text-[13px] leading-[20px] text-[#44464a]">
                          {note.text}
                        </div>
                        <div className="mt-[8px] text-[11px] text-[#8a8c90]">
                          {note.timestamp}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              {activeTab === "tasks" ? (
                <div className="mx-auto w-full max-w-[900px] px-[18px] pb-[40px] pt-[18px]">
                  <div className="mb-[12px] text-[14px] font-[600] text-[#303236]">
                    Tasks
                  </div>

                  <div className="flex gap-[8px]">
                    <input
                      ref={taskInputRef}
                      value={taskDraft}
                      onChange={(event) => setTaskDraft(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") submitTask();
                      }}
                      placeholder="Create a task..."
                      className="h-[34px] min-w-0 flex-1 border border-[#dfe0e3] bg-white px-[10px] text-[13px] text-[#303236] outline-none focus:border-[#80acff] focus:ring-2 focus:ring-[#266df01a]"
                      style={roundedStyle(8)}
                    />
                    <TextButton
                      primary
                      disabled={!taskDraft.trim()}
                      onClick={submitTask}
                    >
                      Add task
                    </TextButton>
                  </div>

                  <div className="mt-[12px] space-y-[7px]">
                    {tasks.map((task) => (
                      <button
                        ref={(node) => forceRadius(node, "9px")}
                        key={task.id}
                        type="button"
                        onClick={() =>
                          setTasks((current) =>
                            current.map((item) =>
                              item.id === task.id
                                ? { ...item, completed: !item.completed }
                                : item,
                            ),
                          )
                        }
                        className="flex min-h-[44px] w-full items-center gap-[9px] border border-[#e5e6e8] bg-white px-[11px] text-left hover:bg-[#f8f8f9]"
                        style={roundedStyle(9)}
                      >
                        <span
                          ref={(node) => forceRadius(node, "5px")}
                          className={[
                            "flex h-[17px] w-[17px] items-center justify-center border",
                            task.completed
                              ? "border-[#266df0] bg-[#266df0] text-white"
                              : "border-[#cfd1d4] bg-white text-transparent",
                          ].join(" ")}
                          style={roundedStyle(5)}
                        >
                          <Check className="h-[11px] w-[11px]" strokeWidth={2.4} />
                        </span>
                        <span
                          className={[
                            "min-w-0 flex-1 truncate text-[13px]",
                            task.completed
                              ? "text-[#8d8f93] line-through"
                              : "text-[#303236]",
                          ].join(" ")}
                        >
                          {task.title}
                        </span>
                        <span className="text-[11px] text-[#8a8c90]">
                          {task.timestamp}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}

              {activeTab === "files" ? (
                <div className="flex h-full items-center justify-center text-center">
                  <div>
                    <FileText className="mx-auto h-[22px] w-[22px] text-[#a2a4a7]" />
                    <div className="mt-[8px] text-[13px] font-[550] text-[#65676b]">
                      No files
                    </div>
                  </div>
                </div>
              ) : null}
            </div>
          </section>

          {commentsOpen ? (
            <aside className="flex w-[340px] shrink-0 flex-col border-l border-[#ececef] bg-white">
              <div className="flex h-[44px] shrink-0 items-center justify-between border-b border-[#ececef] px-[12px]">
                <span className="text-[13px] font-[550] text-[#404246]">
                  All comments
                </span>

                <div className="flex items-center gap-[2px]">
                  <button
                    ref={(node) => forceRadius(node, "7px")}
                    type="button"
                    aria-label="Filter comments"
                    className="flex h-[28px] w-[28px] items-center justify-center text-[#65676b] hover:bg-[#f6f7f7]"
                    style={roundedStyle(7)}
                  >
                    <Filter className="h-[14px] w-[14px]" strokeWidth={1.8} />
                  </button>

                  <button
                    ref={(node) => forceRadius(node, "7px")}
                    type="button"
                    aria-label="Close comments"
                    onClick={() => setCommentsOpen(false)}
                    className="flex h-[28px] w-[28px] items-center justify-center text-[#65676b] hover:bg-[#f6f7f7]"
                    style={roundedStyle(7)}
                  >
                    <X className="h-[14px] w-[14px]" strokeWidth={1.8} />
                  </button>
                </div>
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto px-[12px] py-[12px]">
                {comments.length === 0 ? (
                  <div className="flex h-full min-h-[180px] items-center justify-center text-center">
                    <div>
                      <MessageCircle
                        className="mx-auto h-[22px] w-[22px] text-[#b0b2b6]"
                        strokeWidth={1.6}
                      />
                      <div className="mt-[8px] text-[13px] font-[550] text-[#65676b]">
                        No comments yet
                      </div>
                      <div className="mt-[3px] text-[12px] text-[#96989c]">
                        Add internal context for your team.
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-[9px]">
                    {comments.map((comment) => (
                      <div
                        ref={(node) => forceRadius(node, "9px")}
                        key={comment.id}
                        className="border border-[#e4e5e7] bg-white p-[10px]"
                        style={roundedStyle(9)}
                      >
                        <div className="flex items-center gap-[7px]">
                          <span
                            ref={(node) => forceRadius(node, "9999px")}
                            className="flex h-[18px] w-[18px] items-center justify-center bg-[#9b69ff] text-[9px] font-[650] text-white"
                            style={{ borderRadius: "9999px" }}
                          >
                            E
                          </span>
                          <span className="text-[12px] font-[550] text-[#44464a]">
                            Elisabeth Bangoura
                          </span>
                          <span className="ml-auto text-[10px] text-[#999b9f]">
                            {comment.timestamp}
                          </span>
                        </div>
                        <div className="mt-[7px] text-[13px] leading-[19px] text-[#55575b]">
                          {comment.text}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="shrink-0 border-t border-[#ececef] p-[10px]">
                <div
                  ref={(node) => forceRadius(node, "10px")}
                  className="overflow-hidden border border-[#dfe0e3] bg-white focus-within:border-[#80acff] focus-within:ring-2 focus-within:ring-[#266df01a]"
                  style={roundedStyle(10)}
                >
                  <textarea
                    ref={commentInputRef}
                    value={commentText}
                    onChange={(event) => setCommentText(event.target.value)}
                    rows={4}
                    placeholder="Add comment..."
                    className="min-h-[82px] w-full resize-none px-[10px] py-[9px] text-[13px] leading-[19px] text-[#303236] outline-none placeholder:text-[#a0a2a6]"
                  />

                  <div className="flex h-[38px] items-center justify-between border-t border-[#ececef] px-[7px]">
                    <div className="flex items-center gap-[2px]">
                      <button
                        ref={(node) => forceRadius(node, "6px")}
                        type="button"
                        aria-label="Pick emoji"
                        className="flex h-[26px] w-[26px] items-center justify-center text-[#77797d] hover:bg-[#f6f7f7]"
                        style={roundedStyle(6)}
                      >
                        <Smile className="h-[13px] w-[13px]" strokeWidth={1.8} />
                      </button>
                      <button
                        ref={(node) => forceRadius(node, "6px")}
                        type="button"
                        aria-label="Mention teammate"
                        className="flex h-[26px] w-[26px] items-center justify-center text-[#77797d] hover:bg-[#f6f7f7]"
                        style={roundedStyle(6)}
                      >
                        <AtSign className="h-[13px] w-[13px]" strokeWidth={1.8} />
                      </button>
                    </div>

                    <button
                      ref={(node) => forceRadius(node, "7px")}
                      type="button"
                      disabled={!commentText.trim()}
                      onClick={submitComment}
                      className="h-[27px] bg-[#266df0] px-[9px] text-[12px] font-[550] text-white hover:bg-[#215bc4] disabled:cursor-not-allowed disabled:bg-[#d9dade] disabled:text-[#8e9094]"
                      style={roundedStyle(7)}
                    >
                      Comment
                    </button>
                  </div>
                </div>
              </div>
            </aside>
          ) : null}
        </div>
      </div>

      {showComposeModal ? (
        <div
          role="presentation"
          onMouseDown={() => setShowComposeModal(false)}
          className="fixed inset-0 z-[200] flex items-center justify-center bg-black/[0.20] p-[20px] backdrop-blur-[1px]"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Compose email"
            onMouseDown={(event) => event.stopPropagation()}
            ref={(node) => forceRadius(node, "12px")}
            className="w-full max-w-[620px] overflow-hidden border border-black/[0.08] bg-white shadow-[0_18px_80px_rgba(28,40,64,0.24)]"
            style={roundedStyle(12)}
          >
            <div className="flex h-[48px] items-center justify-between border-b border-[#ececef] px-[14px]">
              <div className="flex items-center gap-[8px] text-[14px] font-[600] text-[#303236]">
                <Mail className="h-[15px] w-[15px]" strokeWidth={1.8} />
                Compose email
              </div>

              <button
                ref={(node) => forceRadius(node, "7px")}
                type="button"
                aria-label="Close composer"
                onClick={() => setShowComposeModal(false)}
                className="flex h-[28px] w-[28px] items-center justify-center text-[#65676b] hover:bg-[#f6f7f7]"
                style={roundedStyle(7)}
              >
                <X className="h-[14px] w-[14px]" strokeWidth={1.8} />
              </button>
            </div>

            <div className="border-b border-[#ececef] px-[14px] py-[10px]">
              <div className="grid grid-cols-[70px_minmax(0,1fr)] items-center gap-[8px]">
                <span className="text-[12px] text-[#77797d]">To</span>
                <div className="truncate text-[13px] text-[#303236]">
                  {person.email || "No email captured"}
                </div>
              </div>
            </div>

            <div className="border-b border-[#ececef] px-[14px] py-[9px]">
              <input
                value={emailSubject}
                onChange={(event) => setEmailSubject(event.target.value)}
                placeholder="Subject"
                className="h-[30px] w-full bg-transparent text-[13px] text-[#303236] outline-none placeholder:text-[#a0a2a6]"
              />
            </div>

            <div className="px-[14px] py-[12px]">
              <textarea
                value={emailBody}
                onChange={(event) => setEmailBody(event.target.value)}
                rows={10}
                placeholder="Write your email..."
                className="w-full resize-none bg-transparent text-[13px] leading-[20px] text-[#303236] outline-none placeholder:text-[#a0a2a6]"
              />
            </div>

            <div className="flex items-center justify-between border-t border-[#ececef] px-[14px] py-[10px]">
              <div className="flex items-center gap-[3px]">
                <IconButton label="Insert link">
                  <Link2 className="h-[14px] w-[14px]" strokeWidth={1.8} />
                </IconButton>
                <IconButton label="Insert template">
                  <FileText className="h-[14px] w-[14px]" strokeWidth={1.8} />
                </IconButton>
              </div>

              <TextButton
                primary
                disabled={!person.email || !emailSubject.trim()}
                onClick={sendEmail}
              >
                <Send className="h-[14px] w-[14px]" strokeWidth={1.8} />
                Send email
              </TextButton>
            </div>
          </div>
        </div>
      ) : null}
    </main>
  );
}