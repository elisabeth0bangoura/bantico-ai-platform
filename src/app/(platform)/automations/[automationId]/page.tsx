"use client";

import {
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import {
  ArrowDownToLine,
  ArrowUpToLine,
  BookOpen,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Clock3,
  FileText,
  ListFilter,
  Instagram,
  Mail,
  MessageCircle,
  MessageSquareReply,
  MoreHorizontal,
  Plus,
  Search,
  Share,
  Sparkles,
  Tag,
  Timer,
  UserCheck,
  UserPlus,
  Send,
  Settings,
  Share2,
  Star,
  Trash2,
  UsersRound,
  Workflow,
  X,
  type LucideIcon,
  Check,
} from "lucide-react";

type ToggleProps = {
  checked: boolean;
  onChange: (value: boolean) => void;
  compact?: boolean;
};

type AutomationStepType =
  | "reply_comment"
  | "send_dm"
  | "ask_email"
  | "capture_email"
  | "create_customer"
  | "add_tag"
  | "set_source"
  | "wait"
  | "condition"
  | "notify_teammate";

type SequenceStep = {
  id: number;
  type: AutomationStepType;
};

type DelayUnit = "days" | "business days";

type StepOption = {
  type: AutomationStepType;
  label: string;
  description: string;
  category: "Conversation" | "Data collection" | "Customer record" | "Logic" | "Team";
  icon: LucideIcon;
};

type SequenceCardProps = {
  id: number;
  type: AutomationStepType;
  stepNumber: number;
  menuOpen: boolean;
  onToggleMenu: (event: ReactMouseEvent<HTMLButtonElement>) => void;
  onAddBefore: () => void;
  onAddAfter: () => void;
  onDelete: () => void;
};

const BLUE = "#266df0";

const STEP_OPTIONS: StepOption[] = [
  {
    type: "reply_comment",
    label: "Reply to comment",
    description: "Publicly reply with a message such as “Check your DMs”.",
    category: "Conversation",
    icon: MessageSquareReply,
  },
  {
    type: "send_dm",
    label: "Send private DM",
    description: "Continue the conversation privately.",
    category: "Conversation",
    icon: Instagram,
  },
  {
    type: "ask_email",
    label: "Ask for email in DM",
    description: "Privately ask the person for their email address.",
    category: "Data collection",
    icon: Mail,
  },
  {
    type: "capture_email",
    label: "Capture email",
    description: "Validate and save the email from the private conversation.",
    category: "Data collection",
    icon: UserCheck,
  },
  {
    type: "create_customer",
    label: "Create or update customer",
    description: "Match the social profile to a persistent customer record.",
    category: "Customer record",
    icon: UserPlus,
  },
  {
    type: "add_tag",
    label: "Add tag",
    description: "Apply a tag such as Wholesale, VIP, or High intent.",
    category: "Customer record",
    icon: Tag,
  },
  {
    type: "set_source",
    label: "Set social source",
    description: "Save the originating post, Reel, comment, and platform.",
    category: "Customer record",
    icon: Share,
  },
  {
    type: "wait",
    label: "Wait",
    description: "Pause before continuing to the next action.",
    category: "Logic",
    icon: Timer,
  },
  {
    type: "condition",
    label: "Add condition",
    description: "Branch based on email capture, reply, purchase, or another event.",
    category: "Logic",
    icon: Workflow,
  },
  {
    type: "notify_teammate",
    label: "Notify teammate",
    description: "Hand off the conversation or alert a team member.",
    category: "Team",
    icon: Sparkles,
  },
];

function getStepOption(type: AutomationStepType) {
  return STEP_OPTIONS.find((option) => option.type === type) ?? STEP_OPTIONS[1];
}

function getStepPlaceholder(type: AutomationStepType) {
  switch (type) {
    case "reply_comment":
      return "I’ve sent you the details in a DM 👋";
    case "send_dm":
      return "Thanks for your interest — here are the details.";
    case "ask_email":
      return "What email should we send this to?";
    case "capture_email":
      return "Email will be captured from the private DM reply";
    case "create_customer":
      return "Create a customer and connect the social profile";
    case "add_tag":
      return "Wholesale";
    case "set_source":
      return "Instagram · Selected Reel";
    case "wait":
      return "Wait 1 day";
    case "condition":
      return "If email was captured";
    case "notify_teammate":
      return "Notify assigned teammate";
    default:
      return "";
  }
}

function AddAutomationStepModal({
  open,
  onClose,
  onSelect,
}: {
  open: boolean;
  onClose: () => void;
  onSelect: (type: AutomationStepType) => void;
}) {
  const [query, setQuery] = useState("");
  const [activeCategory, setActiveCategory] = useState<
    "All" | StepOption["category"]
  >("All");
  const [selectedType, setSelectedType] =
    useState<AutomationStepType>("send_dm");

  useEffect(() => {
    if (!open) {
      setQuery("");
      setActiveCategory("All");
      setSelectedType("send_dm");
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };

    document.addEventListener("keydown", handleEscape);
    return () =>
      document.removeEventListener("keydown", handleEscape);
  }, [open, onClose]);

  if (!open) return null;

  const normalizedQuery = query.trim().toLowerCase();

  const visibleOptions = STEP_OPTIONS.filter((option) => {
    const matchesCategory =
      activeCategory === "All" ||
      option.category === activeCategory;

    const matchesSearch = [
      option.label,
      option.description,
      option.category,
    ]
      .join(" ")
      .toLowerCase()
      .includes(normalizedQuery);

    return matchesCategory && matchesSearch;
  });

  const selectedOption =
    STEP_OPTIONS.find(
      (option) => option.type === selectedType,
    ) ?? STEP_OPTIONS[0];

  const categoryItems: Array<{
    label: "All" | StepOption["category"];
    icon: LucideIcon;
  }> = [
    { label: "All", icon: Workflow },
    { label: "Conversation", icon: MessageCircle },
    { label: "Data collection", icon: Mail },
    { label: "Customer record", icon: UserPlus },
    { label: "Logic", icon: Timer },
    { label: "Team", icon: UsersRound },
  ];

  return (
    <div
      className="fixed inset-0 z-[9998] flex items-center justify-center bg-black/20 px-4 py-4"
      onMouseDown={(event) => {
        if (event.currentTarget === event.target) {
          onClose();
        }
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label="Add automation step"
        className="relative h-[min(680px,calc(100dvh-32px))] w-[min(1030px,calc(100vw-32px))] overflow-hidden rounded-[16px] bg-white/60 p-[3px] shadow-[0_8px_28px_-6px_rgba(28,40,64,0.12),0_18px_88px_-4px_rgba(28,40,64,0.16),0_0_1px_rgba(28,40,64,0.16)] backdrop-blur-[15px]"
        style={{
          transformOrigin: "50% center",
          willChange: "transform, box-shadow",
          transition: "transform 200ms",
        }}
        onMouseDown={(event) =>
          event.stopPropagation()
        }
      >
        <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-[13px] border border-white/70 bg-white">
          <header className="flex h-[42px] shrink-0 items-center justify-between border-b border-[#eeeff1] px-[10px]">
            <div className="px-1.5 text-[13px] font-[550] text-[#101112]">
              Add automation step
            </div>

            <button
              type="button"
              aria-label="Close"
              onClick={onClose}
              className="flex h-7 w-7 items-center justify-center rounded-[6px] text-[#898a8d] transition-colors hover:bg-[#f1f2f3] hover:text-[#101112]"
            >
              <X
                className="h-[14px] w-[14px]"
                strokeWidth={1.8}
              />
            </button>
          </header>

          <div className="grid min-h-0 flex-1 grid-cols-[232px_minmax(0,1fr)]">
            <aside className="min-h-0 border-r border-[#eeeff1] bg-white">
              <div className="h-full overflow-y-auto px-[14px] py-[12px] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                <div className="mb-2 text-[10px] font-[550] uppercase tracking-[0.02em] text-[#898a8d]">
                  Step types
                </div>

                <div className="space-y-0.5">
                  {categoryItems.map((item) => {
                    const Icon = item.icon;
                    const selected =
                      activeCategory === item.label;

                    return (
                      <button
                        key={item.label}
                        type="button"
                        onClick={() =>
                          setActiveCategory(item.label)
                        }
                        className={[
                          "flex h-[36px] w-full items-center gap-2.5 rounded-[6px] px-1.5 text-left transition-colors",
                          selected
                            ? "bg-[#f1f2f3]"
                            : "hover:bg-[#f6f7f7]",
                        ].join(" ")}
                      >
                        <span
                          className={[
                            "flex h-5 w-5 shrink-0 items-center justify-center rounded-[6px] border",
                            selected
                              ? "border-[#d6e5ff] bg-[#e5eeff] text-[#266df0]"
                              : "border-[#eeeff1] bg-[#fbfbfb] text-[#505155]",
                          ].join(" ")}
                        >
                          <Icon
                            className="h-3 w-3"
                            strokeWidth={2}
                          />
                        </span>

                        <span className="min-w-0 flex-1 truncate text-[13px] font-[500] text-[#101112]">
                          {item.label}
                        </span>

                        {selected ? (
                          <Check
                            className="h-3.5 w-3.5 shrink-0 text-[#266df0]"
                            strokeWidth={2}
                          />
                        ) : null}
                      </button>
                    );
                  })}
                </div>

                <div className="mt-5 mb-2 text-[10px] font-[550] uppercase tracking-[0.02em] text-[#898a8d]">
                  Channels
                </div>

                <div className="space-y-0.5">
                  <div className="flex h-[36px] items-center gap-2.5 rounded-[6px] px-1.5">
                    <span className="flex h-5 w-5 items-center justify-center rounded-[6px] border border-[#fad6ff] bg-[#f5f0ff] text-[#cd33de]">
                      <Instagram
                        className="h-3 w-3"
                        strokeWidth={2}
                      />
                    </span>
                    <span className="text-[13px] font-[500] text-[#101112]">
                      Instagram
                    </span>
                  </div>

                  <div className="flex h-[36px] items-center gap-2.5 rounded-[6px] px-1.5">
                    <span className="flex h-5 w-5 items-center justify-center rounded-[6px] border border-[#d6e5ff] bg-[#e5eeff] text-[#266df0]">
                      <MessageCircle
                        className="h-3 w-3"
                        strokeWidth={2}
                      />
                    </span>
                    <span className="text-[13px] font-[500] text-[#101112]">
                      Facebook
                    </span>
                  </div>
                </div>
              </div>
            </aside>

            <main className="relative flex min-h-0 min-w-0 flex-col bg-white">
              <div className="flex h-[61px] shrink-0 items-center border-b border-[#eeeff1] px-[14px]">
                <div className="flex w-full items-center gap-2">
                  <Search
                    className="h-[15px] w-[15px] shrink-0 text-[#898a8d]"
                    strokeWidth={1.8}
                  />
                  <input
                    autoFocus
                    value={query}
                    onChange={(event) =>
                      setQuery(event.target.value)
                    }
                    placeholder="Search actions, customer data, or logic..."
                    autoComplete="off"
                    spellCheck={false}
                    className="h-10 min-w-0 flex-1 border-0 bg-transparent px-0 text-[14px] font-normal text-[#101112] outline-none placeholder:text-[#898a8d]"
                  />
                </div>
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto px-[14px] pb-[58px] pt-[14px] [scrollbar-color:rgba(16,17,18,0.2)_transparent] [scrollbar-width:thin]">
                <div
                  role="listbox"
                  aria-label="Automation steps"
                  className="space-y-2"
                >
                  {visibleOptions.map((option) => {
                    const Icon = option.icon;
                    const selected =
                      selectedType === option.type;

                    return (
                      <button
                        key={option.type}
                        type="button"
                        role="option"
                        aria-selected={selected}
                        onClick={() =>
                          setSelectedType(option.type)
                        }
                        onDoubleClick={() =>
                          onSelect(option.type)
                        }
                        className={[
                          "group relative flex min-h-[82px] w-full items-center rounded-[12px] border bg-white p-[10px] text-left transition-[border-color,background-color,box-shadow]",
                          selected
                            ? "border-[#cbdcff] bg-[#fbfdff] shadow-[0_0_0_1px_rgba(38,109,240,0.06)]"
                            : "border-[#e6e7ea] hover:border-[#d0d2d5] hover:bg-[#fdfdfd]",
                        ].join(" ")}
                      >
                        <span className="mr-3 flex h-[48px] w-[48px] shrink-0 items-center justify-center rounded-[9px] border border-[#e6e7ea] bg-[#fbfbfb]">
                          <span className="flex h-[28px] w-[28px] items-center justify-center rounded-[8px] border border-[#d6e5ff] bg-[#e5eeff]">
                            <Icon
                              className="h-[14px] w-[14px] text-[#266df0]"
                              strokeWidth={1.9}
                            />
                          </span>
                        </span>

                        <span className="min-w-0 flex-1 pr-[118px]">
                          <span className="block text-[13px] font-[550] leading-[18px] text-[#101112]">
                            {option.label}
                          </span>
                          <span className="mt-0.5 block max-w-[650px] text-[11.5px] leading-[16px] text-[#505155]">
                            {option.description}
                          </span>

                          <span className="mt-2 inline-flex h-5 items-center rounded-[5px] border border-[#eeeff1] bg-[#f6f7f7] px-1.5 text-[10px] font-[500] text-[#505155]">
                            {option.category}
                          </span>
                        </span>

                        <span className="absolute right-[12px] top-[12px] inline-flex h-[22px] items-center rounded-[5px] border border-[#e6e7ea] bg-white px-1.5 text-[10px] font-[500] text-[#505155] shadow-[0_1px_1px_rgba(16,17,18,0.03)]">
                          Instagram · Facebook
                        </span>
                      </button>
                    );
                  })}

                  {visibleOptions.length === 0 ? (
                    <div className="flex h-[260px] flex-col items-center justify-center text-center">
                      <div className="text-[13px] font-[550] text-[#101112]">
                        No steps found
                      </div>
                      <div className="mt-1 text-[12px] text-[#898a8d]">
                        Try another search or category.
                      </div>
                    </div>
                  ) : null}
                </div>
              </div>

              <footer className="absolute inset-x-0 bottom-0 flex h-[43px] items-center justify-between border-t border-[#eeeff1] bg-white/95 px-[10px] backdrop-blur-sm">
                <div className="text-[11px] text-[#898a8d]">
                  Double-click a step to add it
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={onClose}
                    className="inline-flex h-8 items-center rounded-[6px] border border-[#d9dade] bg-white px-3 text-[12px] font-[550] text-[#101112] shadow-[0_1px_2px_rgba(16,17,18,0.04)] transition-colors hover:bg-[#f6f7f7]"
                  >
                    Cancel
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      onSelect(selectedOption.type)
                    }
                    className="inline-flex h-8 items-center rounded-[6px] border border-[#266df0] bg-[#266df0] px-3 text-[12px] font-[550] text-white shadow-[0_1px_2px_rgba(38,109,240,0.2)] transition-colors hover:border-[#215bc4] hover:bg-[#215bc4]"
                  >
                    Add step
                  </button>
                </div>
              </footer>
            </main>
          </div>
        </div>
      </section>
    </div>
  );
}

function Toggle({ checked, onChange, compact = false }: ToggleProps) {
  const width = compact ? 30 : 28;
  const height = compact ? 18 : 16;
  const knob = compact ? 14 : 12;

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="relative shrink-0 rounded-full transition-colors duration-150"
      style={{
        width,
        height,
        background: checked ? BLUE : "#d9dade",
        boxShadow: checked
          ? "inset 0 0 0 1px rgba(0,0,0,.03)"
          : "inset 0 0 0 1px rgba(0,0,0,.06)",
      }}
    >
      <span
        className="absolute top-[2px] rounded-full bg-white transition-transform duration-150"
        style={{
          width: knob,
          height: knob,
          left: 2,
          transform: checked
            ? `translateX(${width - knob - 4}px)`
            : "translateX(0)",
          boxShadow: "0 1px 2px rgba(0,0,0,.18)",
        }}
      />
    </button>
  );
}

function SmallIconButton({
  children,
  label,
  onClick,
}: {
  children: ReactNode;
  label: string;
  onClick?: (event: ReactMouseEvent<HTMLButtonElement>) => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="flex h-[28px] w-[28px] items-center justify-center rounded-[6px] text-[#62646a] hover:bg-[#f4f5f5]"
    >
      {children}
    </button>
  );
}

function TabButton({
  active,
  icon: Icon,
  children,
  onClick,
}: {
  active?: boolean;
  icon: LucideIcon;
  children: ReactNode;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        "relative flex h-full items-center gap-[6px] px-[7px] text-[13px]",
        active ? "font-[550] text-[#17181a]" : "font-[450] text-[#5c5f64]",
      ].join(" ")}
    >
      <Icon className="h-[14px] w-[14px]" strokeWidth={1.7} />
      <span>{children}</span>
      {active && (
        <span className="absolute bottom-[-1px] left-[4px] right-[4px] h-[2px] rounded-t bg-[#1d1e20]" />
      )}
    </button>
  );
}

function SelectButton({
  children,
  className = "",
  onClick,
}: {
  children: ReactNode;
  className?: string;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        "flex h-[31px] items-center justify-between gap-[8px] rounded-[7px] border border-[#e1e2e4] bg-white px-[10px]",
        "text-[13px] font-[450] text-[#252629] shadow-[0_1px_1px_rgba(0,0,0,0.02)] hover:bg-[#fafafa]",
        className,
      ].join(" ")}
    >
      <span className="truncate">{children}</span>
      <ChevronDown
        className="h-[13px] w-[13px] shrink-0 text-[#77797e]"
        strokeWidth={1.8}
      />
    </button>
  );
}

function StepMenuItem({
  icon: Icon,
  children,
  danger = false,
  onClick,
}: {
  icon: LucideIcon;
  children: ReactNode;
  danger?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className={[
        "flex h-[32px] w-full items-center gap-[8px] rounded-[7px] px-[8px] text-left text-[13px] font-[450]",
        danger
          ? "text-[#eb3b3b] hover:bg-[#ffebeb]"
          : "text-[#242528] hover:bg-[#f6f7f7]",
      ].join(" ")}
    >
      <Icon className="h-[14px] w-[14px] shrink-0" strokeWidth={1.8} />
      <span>{children}</span>
    </button>
  );
}

function SequenceCard({
  id,
  type,
  stepNumber,
  menuOpen,
  onToggleMenu,
  onAddBefore,
  onAddAfter,
  onDelete,
}: SequenceCardProps) {
  const option = getStepOption(type);
  const StepIcon = option.icon;
  const isMessageStep =
    type === "reply_comment" ||
    type === "send_dm" ||
    type === "ask_email";

  return (
    <div
      data-step-card-id={id}
      className={[
        "relative w-full rounded-[10px] border bg-white shadow-[0_1px_2px_rgba(16,24,40,0.025)]",
        menuOpen ? "border-[#266df0]" : "border-[#dfe1e4]",
      ].join(" ")}
    >
      <div className="flex h-[36px] items-center justify-between rounded-t-[10px] border-b border-[#e6e7ea] px-[11px]">
        <div className="flex items-center gap-[7px]">
          <span className="flex h-[18px] w-[18px] items-center justify-center rounded-[5px] border border-[#c9d8fa] bg-[#edf3ff]">
            <StepIcon
              className="h-[12px] w-[12px] text-[#266df0]"
              strokeWidth={1.9}
            />
          </span>
          <span className="text-[12px] font-[550] text-[#202124]">
            Step {stepNumber}
          </span>
          <span className="text-[12px] font-[450] text-[#606267]">
            {option.label}
          </span>
        </div>

        <div className="relative" data-step-menu-root>
          <SmallIconButton
            label={`Step ${stepNumber} options`}
            onClick={onToggleMenu}
          >
            <MoreHorizontal className="h-[14px] w-[14px]" strokeWidth={1.8} />
          </SmallIconButton>

          {menuOpen && (
            <div
              role="menu"
              aria-orientation="vertical"
              className="absolute right-[-2px] top-[30px] z-[1000] flex w-[210px] flex-col gap-[1px] rounded-[12px] bg-white p-[4px] shadow-[0_0_0_1px_rgba(28,40,64,0.04),0_4px_8px_-4px_rgba(28,40,64,0.12),0_4px_12px_-2px_rgba(24,41,75,0.16)]"
            >
              <StepMenuItem icon={ArrowUpToLine} onClick={onAddBefore}>
                Add step before
              </StepMenuItem>

              <StepMenuItem icon={ArrowDownToLine} onClick={onAddAfter}>
                Add step after
              </StepMenuItem>

              <div role="separator" className="my-[3px] h-px bg-[#ececee]" />

              <StepMenuItem icon={Trash2} danger onClick={onDelete}>
                Delete step
              </StepMenuItem>
            </div>
          )}
        </div>
      </div>

      <div className="overflow-hidden rounded-b-[10px] px-[11px] pb-[15px] pt-[9px]">
        {isMessageStep ? (
          <>
            <div className="grid grid-cols-[58px_1fr] items-center gap-[7px]">
              <span className="text-[11px] font-[450] text-[#85878c]">
                {type === "reply_comment" ? "Reply" : type === "ask_email" ? "Prompt" : "Message"}
              </span>
              <input
                aria-label={`Step ${stepNumber} message`}
                placeholder={getStepPlaceholder(type)}
                className="h-[31px] min-w-0 bg-transparent px-[1px] text-[13px] text-[#252629] outline-none placeholder:text-[#6d7075]"
              />
            </div>

            <div className="h-px bg-[#ececee]" />

            <div className="min-h-[142px] pt-[17px]">
              <textarea
                aria-label={`Step ${stepNumber} body`}
                placeholder={
                  type === "reply_comment"
                    ? "Publicly tell the person to check their DMs"
                    : type === "ask_email"
                      ? "Ask for the email privately inside the DM"
                      : "Write the private DM message"
                }
                className="h-[58px] w-full resize-none bg-transparent text-[13px] leading-[20px] text-[#252629] outline-none placeholder:text-[#74767b]"
              />

              <div className="mt-[13px]">
                <div className="text-[9px] font-[600] uppercase tracking-[0.035em] text-[#77797e]">
                  Safety
                </div>
                <div className="mt-[7px] text-[12px] text-[#484a4f]">
                  {type === "reply_comment"
                    ? "Do not request personal information publicly. Move the conversation into DMs."
                    : "Email capture happens privately inside the DM conversation."}
                </div>
              </div>
            </div>
          </>
        ) : (
          <div className="min-h-[178px]">
            <div className="text-[10px] font-[600] uppercase tracking-[0.035em] text-[#77797e]">
              Configuration
            </div>

            <div className="mt-[10px] rounded-[8px] border border-[#e6e7ea] bg-[#fbfbfb] px-[10px] py-[9px]">
              <div className="text-[13px] font-[500] text-[#34363a]">
                {getStepPlaceholder(type)}
              </div>
              <div className="mt-[3px] text-[11px] leading-[16px] text-[#77797e]">
                Configure this step from the settings panel after adding it.
              </div>
            </div>
          </div>
        )}
      </div>

    </div>
  );
}

function FlowConnector({ children }: { children: ReactNode }) {
  return (
    <div className="relative flex h-[63px] w-full items-center justify-center">
      <div className="absolute bottom-0 left-1/2 top-0 w-px -translate-x-1/2 bg-[#dfe1e4]" />
      <div className="absolute bottom-[1px] left-1/2 -translate-x-1/2 text-[#d0d2d5]">
        <ChevronDown className="h-[15px] w-[15px]" strokeWidth={1.4} />
      </div>
      <div className="relative z-10">{children}</div>
    </div>
  );
}


function InsightCard({
  label,
  success = false,
}: {
  label: string;
  success?: boolean;
}) {
  return (
    <div
      className={"flex h-[58px] min-w-0 flex-1 flex-col justify-between rounded-[9px] border px-[11px] py-[8px]"}
    >
<div className="flex w-full items-baseline">
  <span
    className={[
      "text-[14px] font-[600]",
      success ? "text-[#007d53]" : "text-[#252629]",
    ].join(" ")}
  >
    0
  </span>

  <span
    className={[
      "ml-auto text-right text-[10px] font-[450]",
      success ? "text-[rgba(0,125,83,.6)]" : "text-[#96989d]",
    ].join(" ")}
  >
    0 %
  </span>
</div>

      <span
        className={[
          "text-[10px] font-[450]",
          success ? "text-[rgba(0,125,83,.65)]" : "text-[#85878c]",
        ].join(" ")}
      >
        {label}
      </span>
    </div>
  );
}

function RecipientActivityIllustration() {
  return (
    <svg
      width="260"
      height="140"
      viewBox="0 0 260 140"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M70.5 93L29 76M70.5 70L29 53M107.5 67L66 50M179.5 103L138 86M179.5 80L138 63M216.5 77L175 60"
        stroke="#99A2AF"
        strokeWidth="0.6"
        strokeDasharray="4 4"
        opacity="0.55"
      />
      <path
        d="M128.5 61L87 44M128.5 38L87 21M165.5 35L124 18"
        stroke="#266DF0"
        strokeWidth="0.6"
        strokeDasharray="4 4"
        opacity="0.55"
      />

      <g transform="translate(62 59) rotate(-8 31 28)">
        <rect
          x="0.5"
          y="0.5"
          width="61"
          height="55"
          rx="11"
          fill="#FBFBFB"
          stroke="#99A2AF"
          strokeWidth="0.8"
        />
        <path
          d="M4 10L25 28C29 31.4 33 31.4 37 28L58 10"
          stroke="#99A2AF"
          strokeWidth="0.8"
          strokeLinejoin="round"
        />
        <path
          d="M4 47L23 27M58 47L39 27"
          stroke="#99A2AF"
          strokeWidth="0.8"
        />
      </g>

      <g transform="translate(117 20) rotate(-8 31 28)">
        <rect
          x="0.5"
          y="0.5"
          width="61"
          height="55"
          rx="11"
          fill="#FBFBFB"
          stroke="#266DF0"
          strokeWidth="0.8"
        />
        <path
          d="M4 10L25 28C29 31.4 33 31.4 37 28L58 10"
          stroke="#266DF0"
          strokeWidth="0.8"
          strokeLinejoin="round"
        />
        <path
          d="M4 47L23 27M58 47L39 27"
          stroke="#266DF0"
          strokeWidth="0.8"
        />
      </g>

      <g transform="translate(161 47) rotate(-8 31 28)">
        <rect
          x="0.5"
          y="0.5"
          width="61"
          height="55"
          rx="11"
          fill="#FBFBFB"
          stroke="#99A2AF"
          strokeWidth="0.8"
        />
        <path
          d="M4 10L25 28C29 31.4 33 31.4 37 28L58 10"
          stroke="#99A2AF"
          strokeWidth="0.8"
          strokeLinejoin="round"
        />
        <path
          d="M4 47L23 27M58 47L39 27"
          stroke="#99A2AF"
          strokeWidth="0.8"
        />
      </g>
    </svg>
  );
}

function RecipientsView() {
  return (
    <div className="flex min-h-0 flex-1 bg-white">
      <section className="relative flex w-[52%] min-w-[260px] max-w-[450px] flex-col border-r border-[#e6e7ea] bg-white">
        <div className="flex h-[49px] shrink-0 items-center justify-between border-b border-[#e6e7ea] px-[14px]">
          <div className="flex items-center gap-[7px]">
            <span className="text-[13px] font-[500] text-[#252629]">
              Enrolled contacts
            </span>
            <span className="rounded-[4px] bg-[#f1f2f3] px-[5px] py-[1px] text-[10px] font-[500] text-[#77797e]">
              0
            </span>
          </div>

          <button
            type="button"
            className="flex h-[30px] items-center gap-[7px] rounded-[7px] border border-[#e1e2e4] bg-white px-[10px] text-[12px] font-[450] text-[#54565b] shadow-[0_1px_1px_rgba(0,0,0,.02)] hover:bg-[#f8f8f8]"
          >
            <ListFilter className="h-[13px] w-[13px]" strokeWidth={1.75} />
            Filter
          </button>
        </div>

        <div className="bantico-scrollbar min-h-0 flex-1 overflow-y-auto">
          <div className="flex min-h-[300px] h-full items-center justify-center px-[20px]">
            <span className="text-[12px] font-[450] text-[#77797e]">
              No enrolled contacts
            </span>
          </div>
        </div>

        <div className="shrink-0 border-t border-[#e6e7ea] bg-white px-[14px] pb-[14px] pt-[12px]">
          <div className="mb-[9px] text-[12px] font-[550] text-[#303135]">
            Insights
          </div>

          <div className="flex gap-[8px]">
            <InsightCard label="Active" success />
            <InsightCard label="Enrolled" />
            <InsightCard label="Exited" />
          </div>
        </div>

        <div className="absolute bottom-0 right-[-3px] top-0 z-10 w-[6px] cursor-col-resize" />
      </section>

      <section className="flex min-w-0 flex-1 items-center justify-center bg-[#fbfbfb] px-[36px]">
        <div className="flex max-w-[445px] flex-col items-center text-center">
          <RecipientActivityIllustration />

          <h2 className="mt-[9px] text-[16px] font-[650] tracking-[-0.01em] text-[#242528]">
            No automation activity yet
          </h2>

          <p className="mt-[8px] max-w-[430px] text-[13px] leading-[19px] text-[#72747a]">
            Once contacts enter this automation, you&apos;ll be able to track replies, captured emails, handoffs, and conversions here
          </p>
        </div>
      </section>
    </div>
  );
}


function SettingsView() {
  const [delegatedSending, setDelegatedSending] = useState(false);
  const [senderSearch, setSenderSearch] = useState("");

  const canInvite = delegatedSending && senderSearch.trim().length > 0;

  return (
    <div className="bantico-scrollbar min-h-0 flex-1 overflow-y-auto bg-[#fbfbfb]">
      <div className="mx-auto w-full max-w-[720px] px-[24px] pb-[80px] pt-[30px]">
        <section>
          <h2 className="text-[14px] font-[650] text-[#202124]">
            Channel settings
          </h2>

          <div className="mt-[13px] overflow-hidden rounded-[10px] border border-[#e1e2e4] bg-white">
            <div className="flex min-h-[54px] items-center justify-between gap-[24px] px-[14px]">
              <span className="text-[13px] font-[450] text-[#34363a]">
                Connected account
              </span>

              <button
                type="button"
                className="flex h-[30px] min-w-[210px] items-center justify-between gap-[12px] rounded-[7px] border border-[#dfe1e4] bg-white px-[10px] text-[12px] font-[450] text-[#34363a] shadow-[0_1px_1px_rgba(0,0,0,.02)] hover:bg-[#fafafa]"
              >
                <span className="flex min-w-0 items-center gap-[7px]">
                  <span className="truncate">Instagram business account</span>
                  <Mail
                    className="h-[13px] w-[13px] shrink-0 text-[#6b6d72]"
                    strokeWidth={1.7}
                  />
                </span>

                <ChevronDown
                  className="h-[13px] w-[13px] shrink-0 text-[#77797e]"
                  strokeWidth={1.8}
                />
              </button>
            </div>
          </div>
        </section>

        <section className="mt-[28px]">
          <h2 className="text-[14px] font-[650] text-[#202124]">
            Team access
          </h2>

          <div className="mt-[13px] overflow-hidden rounded-[10px] border border-[#e1e2e4] bg-white">
            <div className="flex min-h-[72px] items-center justify-between gap-[28px] px-[14px] py-[12px]">
              <div className="min-w-0">
                <div className="text-[13px] font-[500] text-[#34363a]">
                  Allow teammate handoff
                </div>
                <p className="mt-[3px] text-[11px] leading-[16px] text-[#77797e]">
                  Allow automations to pause and assign conversations to workspace members.
                </p>
              </div>

              <Toggle
                checked={delegatedSending}
                onChange={setDelegatedSending}
                compact
              />
            </div>

            <div className="h-px bg-[#ececee]" />

            <div className="flex items-center gap-[8px] px-[14px] py-[12px]">
              <div
                className={[
                  "flex h-[32px] min-w-0 flex-1 items-center gap-[8px] rounded-[7px] border px-[10px]",
                  delegatedSending
                    ? "border-[#dfe1e4] bg-white"
                    : "border-[#e6e7ea] bg-[#f8f8f8]",
                ].join(" ")}
              >
                <Search
                  className={[
                    "h-[13px] w-[13px] shrink-0",
                    delegatedSending ? "text-[#707278]" : "text-[#a4a6aa]",
                  ].join(" ")}
                  strokeWidth={1.8}
                />

                <input
                  aria-label="Search teammate"
                  value={senderSearch}
                  disabled={!delegatedSending}
                  onChange={(event) => setSenderSearch(event.target.value)}
                  placeholder="Search teammate..."
                  className="min-w-0 flex-1 bg-transparent text-[12px] text-[#34363a] outline-none placeholder:text-[#909297] disabled:cursor-not-allowed"
                />
              </div>

              <button
                type="button"
                disabled={!canInvite}
                className="flex h-[32px] shrink-0 items-center gap-[7px] rounded-[7px] bg-[#266df0] px-[11px] text-[12px] font-[550] text-white shadow-[0_1px_2px_rgba(38,109,240,.18)] hover:bg-[#215bc4] disabled:cursor-not-allowed disabled:bg-[#d6e5ff] disabled:text-[#80acff] disabled:shadow-none"
              >
                <UserPlus className="h-[13px] w-[13px]" strokeWidth={1.8} />
                Add teammate
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}

export default function AutomationSequenceEditorPage() {
  const nextStepId = useRef(4);

  const [steps, setSteps] = useState<SequenceStep[]>([
    { id: 1, type: "reply_comment" },
    { id: 2, type: "send_dm" },
    { id: 3, type: "ask_email" },
  ]);
  const [activeTab, setActiveTab] = useState<"editor" | "recipients" | "settings">("editor");
  const [openStepMenuId, setOpenStepMenuId] = useState<number | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [businessDays, setBusinessDays] = useState(true);
  const [threadEmails, setThreadEmails] = useState(true);
  const [signature, setSignature] = useState(true);
  const [stepPickerOpen, setStepPickerOpen] = useState(false);
  const [openDelayIndex, setOpenDelayIndex] = useState<number | null>(null);
  const [startDelayOpen, setStartDelayOpen] = useState(false);
  const [startDelay, setStartDelay] = useState(0);
  const [delayValues, setDelayValues] = useState<
    Record<number, { amount: number; unit: DelayUnit }>
  >({
    1: { amount: 1, unit: "business days" },
    2: { amount: 1, unit: "business days" },
  });
  const [pendingInsert, setPendingInsert] = useState<
    | { mode: "end" }
    | { mode: "before"; stepId: number }
    | { mode: "after"; stepId: number }
    | null
  >(null);

  useEffect(() => {
    const closeMenuOnOutsideClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;

      if (!target?.closest("[data-step-menu-root]")) {
        setOpenStepMenuId(null);
      }

      if (!target?.closest("[data-delay-popover-root]")) {
        setOpenDelayIndex(null);
      }

      if (!target?.closest("[data-start-delay-popover-root]")) {
        setStartDelayOpen(false);
      }
    };

    const closeMenuOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpenStepMenuId(null);
        setOpenDelayIndex(null);
        setStartDelayOpen(false);
      }
    };

    document.addEventListener("mousedown", closeMenuOnOutsideClick);
    document.addEventListener("keydown", closeMenuOnEscape);

    return () => {
      document.removeEventListener("mousedown", closeMenuOnOutsideClick);
      document.removeEventListener("keydown", closeMenuOnEscape);
    };
  }, []);

  const createStep = (type: AutomationStepType): SequenceStep => {
    const step = { id: nextStepId.current, type };
    nextStepId.current += 1;
    return step;
  };

  const openStepPickerAtEnd = () => {
    setPendingInsert({ mode: "end" });
    setStepPickerOpen(true);
    setOpenStepMenuId(null);
  };

  const openStepPickerBefore = (stepId: number) => {
    setPendingInsert({ mode: "before", stepId });
    setStepPickerOpen(true);
    setOpenStepMenuId(null);
  };

  const openStepPickerAfter = (stepId: number) => {
    setPendingInsert({ mode: "after", stepId });
    setStepPickerOpen(true);
    setOpenStepMenuId(null);
  };

  const handleSelectStep = (type: AutomationStepType) => {
    if (!pendingInsert) return;

    setSteps((current) => {
      const nextStep = createStep(type);

      if (pendingInsert.mode === "end") {
        return [...current, nextStep];
      }

      const index = current.findIndex((step) => step.id === pendingInsert.stepId);
      if (index === -1) return [...current, nextStep];

      const next = [...current];
      next.splice(
        pendingInsert.mode === "before" ? index : index + 1,
        0,
        nextStep,
      );
      return next;
    });

    setStepPickerOpen(false);
    setPendingInsert(null);
  };

  const deleteStep = (stepId: number) => {
    setSteps((current) => current.filter((step) => step.id !== stepId));
    setOpenStepMenuId(null);
  };

  return (
    <div className="bantico-sequence-ui h-screen min-h-[720px] w-full min-w-[1180px] overflow-hidden bg-white text-[#18191b]">
      <style>{`
        .bantico-sequence-ui,
        .bantico-sequence-ui * {
          box-sizing: border-box;
        }

        .bantico-sequence-ui {
          font-family: Inter, ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
          font-size: 13px;
          line-height: 1.5;
          -webkit-font-smoothing: antialiased;
          text-rendering: optimizeLegibility;
        }

        .bantico-scrollbar {
          scrollbar-width: thin;
          scrollbar-color: rgba(16,17,18,.17) transparent;
        }

        .bantico-scrollbar::-webkit-scrollbar {
          width: 8px;
          height: 8px;
        }

        .bantico-scrollbar::-webkit-scrollbar-track {
          background: transparent;
        }

        .bantico-scrollbar::-webkit-scrollbar-thumb {
          background: rgba(16,17,18,.16);
          border: 2px solid transparent;
          border-radius: 999px;
          background-clip: padding-box;
        }

        .bantico-sequence-ui button,
        .bantico-sequence-ui input,
        .bantico-sequence-ui textarea {
          font: inherit;
        }
      `}</style>

      <div className="flex h-full min-h-0 w-full">
        <main className="flex min-w-0 flex-1 flex-col bg-white">
          <header className="flex h-[44px] shrink-0 items-center justify-between border-b border-[#e6e7ea] px-[14px]">
            <div className="flex min-w-0 items-center gap-[8px]">
              <div className="flex items-center gap-[6px] text-[13px] text-[#64666b]">
                <Send className="h-[14px] w-[14px]" strokeWidth={1.7} />
                <span>Automations</span>
              </div>
              <ChevronRight
                className="h-[12px] w-[12px] text-[#b0b2b6]"
                strokeWidth={1.8}
              />
              <span className="truncate text-[13px] font-[550] text-[#202124]">
                Untitled Automation
              </span>
              <SmallIconButton label="Add to favorites">
                <Star className="h-[14px] w-[14px]" strokeWidth={1.6} />
              </SmallIconButton>
            </div>

            <div className="flex items-center gap-[4px]">
              <span className="mr-[2px] flex h-[21px] w-[21px] items-center justify-center rounded-full bg-[#9b69ff] text-[11px] font-[650] text-white">
                E
              </span>
              <button
                type="button"
                className="flex h-[29px] items-center gap-[6px] rounded-[6px] px-[8px] text-[13px] text-[#55575c] hover:bg-[#f5f6f6]"
              >
                <Share2 className="h-[13px] w-[13px]" strokeWidth={1.8} />
                Share
              </button>
              <SmallIconButton label="Help">
                <CircleHelp className="h-[14px] w-[14px]" strokeWidth={1.7} />
              </SmallIconButton>
              <SmallIconButton label="Automation menu">
                <MoreHorizontal
                  className="h-[15px] w-[15px]"
                  strokeWidth={1.8}
                />
              </SmallIconButton>
            </div>
          </header>

          <div className="flex h-[44px] shrink-0 items-center justify-between border-b border-[#e6e7ea] px-[12px]">
            <div className="flex h-full items-center gap-[8px]">
              <TabButton
                active={activeTab === "editor"}
                icon={Send}
                onClick={() => {
                  setActiveTab("editor");
                  setOpenStepMenuId(null);
                }}
              >
                Editor
              </TabButton>
              <TabButton
                active={activeTab === "recipients"}
                icon={UsersRound}
                onClick={() => {
                  setActiveTab("recipients");
                  setOpenStepMenuId(null);
                }}
              >
                Enrolled contacts
                <span className="ml-[-1px] rounded-[4px] bg-[#f1f2f3] px-[4px] py-[1px] text-[10px] text-[#77797e]">
                  0
                </span>
              </TabButton>
              <TabButton
                active={activeTab === "settings"}
                icon={Settings}
                onClick={() => {
                  setActiveTab("settings");
                  setOpenStepMenuId(null);
                }}
              >
                Settings
              </TabButton>
            </div>

            <div className="flex items-center gap-[9px]">
              <label className="flex h-[29px] cursor-pointer items-center gap-[7px] rounded-[7px] border border-[#e2e3e5] bg-white px-[8px] text-[12px] text-[#5f6166] shadow-[0_1px_1px_rgba(0,0,0,.02)]">
                <Toggle checked={enabled} onChange={setEnabled} />
                <span>Enable automation</span>
              </label>
              <button
                type="button"
                disabled={!enabled}
                className="flex h-[31px] items-center gap-[7px] rounded-[7px] bg-[#8eb6ff] px-[11px] text-[12px] font-[550] text-white disabled:cursor-not-allowed disabled:opacity-65"
              >
                <UsersRound className="h-[13px] w-[13px]" strokeWidth={1.8} />
                Enroll contacts
              </button>
            </div>
          </div>

          {activeTab === "editor" ? (
          <div className="flex min-h-0 flex-1">
            <section className="flex min-w-0 flex-1 flex-col border-r border-[#e6e7ea] bg-[#fbfbfb]">
              <div className="shrink-0 px-[14px] pt-[14px]">
                <div className="flex h-[42px] items-center justify-between rounded-[9px] border border-[#cfe0ff] bg-[#e7f0ff] px-[11px]">
                  <div className="flex items-center gap-[8px] text-[13px] font-[500] text-[#215bc4]">
                    <CircleHelp
                      className="h-[14px] w-[14px]"
                      strokeWidth={1.7}
                    />
                    This automation has not yet been published
                  </div>
                  <button
                    type="button"
                    className="h-[29px] rounded-[7px] bg-[#266df0] px-[11px] text-[12px] font-[600] text-white shadow-[0_1px_2px_rgba(38,109,240,.25)] hover:bg-[#215bc4]"
                  >
                    Publish automation
                  </button>
                </div>
              </div>

              <div className="bantico-scrollbar min-h-0 flex-1 overflow-y-auto px-[14px] pb-[80px] pt-[6px]">
                <div className="mx-auto flex w-full max-w-[680px] flex-col items-center">
                  <FlowConnector>
                    <div
                      className="relative"
                      data-start-delay-popover-root
                    >
                      <SelectButton
                        className="h-[30px] min-w-[223px] text-[12px] text-[#5c5e63]"
                        onClick={() =>
                          setStartDelayOpen((current) => !current)
                        }
                      >
                        <span className="flex items-center gap-[7px]">
                          <Clock3
                            className="h-[13px] w-[13px]"
                            strokeWidth={1.7}
                          />
                          {startDelay === 0
                            ? "Start when trigger matches"
                            : `Start ${startDelay} business ${
                                startDelay === 1 ? "day" : "days"
                              } after trigger`}
                        </span>
                      </SelectButton>

                      {startDelayOpen ? (
                        <div
                          role="dialog"
                          aria-label="Configure start delay"
                          className="absolute left-1/2 top-[35px] z-[2147483646] flex h-[42px] w-[238px] -translate-x-1/2 items-center overflow-hidden rounded-[12px] bg-white p-[4px] shadow-[inset_0_0_0_1px_rgba(0,0,0,0),0_0_0_1px_rgba(28,40,64,0.04),0_4px_8px_-4px_rgba(28,40,64,0.12),0_4px_12px_-2px_rgba(24,41,75,0.16)]"
                          style={{
                            transformOrigin: "50% 0px",
                            animationDuration: "80ms",
                            animationTimingFunction: "ease",
                            backfaceVisibility: "hidden",
                            perspective: "1000px",
                            willChange: "opacity, transform",
                          }}
                        >
                          <div className="flex h-[34px] w-[96px] shrink-0 items-center rounded-[8px] border border-[#eeeff1] bg-white shadow-[inset_0_0_0_1px_rgba(0,0,0,0.01)]">
                            <input
                              min={0}
                              max={99}
                              type="number"
                              autoFocus
                              value={startDelay}
                              onChange={(event) => {
                                const nextAmount = Math.min(
                                  99,
                                  Math.max(
                                    0,
                                    Number(event.target.value) || 0,
                                  ),
                                );

                                setStartDelay(nextAmount);
                              }}
                              className="h-full w-full bg-transparent px-[10px] text-left text-[13px] font-[500] leading-[34px] text-[#101112] outline-none"
                            />
                          </div>

                          <div className="flex h-[34px] min-w-[128px] flex-1 items-center whitespace-nowrap px-[10px] text-[13px] font-[500] text-[#101112]">
                            business days
                          </div>
                        </div>
                      ) : null}
                    </div>
                  </FlowConnector>

                  {steps.length === 0 ? (
                    <div className="flex w-full flex-col items-center rounded-[10px] border border-dashed border-[#d9dade] bg-white py-[36px] text-[13px] text-[#72747a]">
                      No automation steps yet
                    </div>
                  ) : (
                    steps.map((step, index) => (
                      <div key={step.id} className="contents">
                        {index > 0 && (
                          <FlowConnector>
                            <div
                              className="relative"
                              data-delay-popover-root
                            >
                              <SelectButton
                                className="h-[30px] min-w-[180px] text-[12px] text-[#3e4044]"
                                onClick={() =>
                                  setOpenDelayIndex((current) =>
                                    current === index ? null : index,
                                  )
                                }
                              >
                                <span className="flex items-center gap-[7px]">
                                  <Clock3
                                    className="h-[13px] w-[13px]"
                                    strokeWidth={1.7}
                                  />
                                  Wait{" "}
                                  {delayValues[index]?.amount ?? 1}{" "}
                                  {delayValues[index]?.unit ?? "business days"}
                                </span>
                              </SelectButton>

                              {openDelayIndex === index ? (
                                <div
                                  role="dialog"
                                  aria-label="Configure delay"
                                  className="absolute left-1/2 top-[35px] z-[2147483646] flex h-[42px] w-[238px] -translate-x-1/2 items-center overflow-hidden rounded-[12px] bg-white p-[4px] shadow-[inset_0_0_0_1px_rgba(0,0,0,0),0_0_0_1px_rgba(28,40,64,0.04),0_4px_8px_-4px_rgba(28,40,64,0.12),0_4px_12px_-2px_rgba(24,41,75,0.16)]"
                                  style={{
                                    transformOrigin: "50% 0px",
                                    animationDuration: "80ms",
                                    animationTimingFunction: "ease",
                                    backfaceVisibility: "hidden",
                                    perspective: "1000px",
                                    willChange: "opacity, transform",
                                  }}
                                >
                                  <div className="flex h-[34px] w-[96px] shrink-0 items-center rounded-[8px] border border-[#eeeff1] bg-white shadow-[inset_0_0_0_1px_rgba(0,0,0,0.01)]">
                                    <input
                                      min={1}
                                      max={99}
                                      type="number"
                                      autoFocus
                                      value={
                                        delayValues[index]?.amount ?? 1
                                      }
                                      onChange={(event) => {
                                        const nextAmount = Math.min(
                                          99,
                                          Math.max(
                                            1,
                                            Number(event.target.value) || 1,
                                          ),
                                        );

                                        setDelayValues((current) => ({
                                          ...current,
                                          [index]: {
                                            amount: nextAmount,
                                            unit: "business days",
                                          },
                                        }));
                                      }}
                                      className="h-full w-full bg-transparent px-[10px] text-left text-[13px] font-[500] leading-[34px] text-[#101112] outline-none"
                                    />
                                  </div>

                                  <div className="flex h-[34px] min-w-[128px] flex-1 items-center whitespace-nowrap px-[10px] text-[13px] font-[500] text-[#101112]">
                                    business days
                                  </div>
                                </div>
                              ) : null}
                            </div>
                          </FlowConnector>
                        )}

                        <SequenceCard
                          id={step.id}
                          type={step.type}
                          stepNumber={index + 1}
                          menuOpen={openStepMenuId === step.id}
                          onToggleMenu={(event) => {
                            event.stopPropagation();
                            setOpenStepMenuId((current) =>
                              current === step.id ? null : step.id,
                            );
                          }}
                          onAddBefore={() => openStepPickerBefore(step.id)}
                          onAddAfter={() => openStepPickerAfter(step.id)}
                          onDelete={() => deleteStep(step.id)}
                        />
                      </div>
                    ))
                  )}

                  <div className="relative flex h-[72px] w-full items-center justify-center">
                    <div className="absolute bottom-[28px] left-1/2 top-0 w-px -translate-x-1/2 bg-[#dfe1e4]" />
                    <button
                      type="button"
                      onClick={openStepPickerAtEnd}
                      className="relative z-10 mt-[21px] flex h-[30px] items-center gap-[7px] rounded-[7px] border border-[#dfe1e4] bg-white px-[11px] text-[12px] text-[#3f4145] shadow-[0_1px_2px_rgba(0,0,0,.025)] hover:bg-[#fafafa]"
                    >
                      <Plus className="h-[13px] w-[13px]" strokeWidth={1.8} />
                      Add automation step
                    </button>
                  </div>
                </div>
              </div>
            </section>

            <aside className="bantico-scrollbar flex w-[400px] shrink-0 flex-col overflow-y-auto bg-white">
              <div className="flex min-h-full flex-col px-[18px] pb-[16px] pt-[18px]">
                <div>
                  <div className="flex items-center gap-[10px]">
                    <span className="flex h-[29px] w-[29px] items-center justify-center rounded-[8px] border border-[#e5dcff] bg-[#f5f0ff]">
                      <Send
                        className="h-[15px] w-[15px] text-[#6238b5]"
                        strokeWidth={1.8}
                      />
                    </span>
                    <button
                      type="button"
                      className="text-[14px] font-[650] text-[#202124]"
                    >
                      Untitled Automation
                    </button>
                  </div>
                  <textarea
                    aria-label="Automation description"
                    placeholder="Describe what this automation should do..."
                    className="mt-[13px] h-[30px] w-full resize-none bg-transparent text-[13px] text-[#4f5156] outline-none placeholder:text-[#85878c]"
                  />
                </div>

                <div className="my-[9px] h-px bg-[#ececee]" />

                <section className="pb-[16px] pt-[2px]">
                  <h2 className="text-[13px] font-[650] text-[#202124]">
                    Trigger
                  </h2>

                  <div className="mt-[13px] text-[11px] font-[450] text-[#696b70]">
                    Run when
                  </div>
                  <div className="mt-[5px] flex items-center gap-[6px]">
                    <SelectButton className="w-[78px]">09:00</SelectButton>
                    <span className="text-[12px] text-[#8a8c91]">-</span>
                    <SelectButton className="w-[78px]">17:00</SelectButton>
                    <SelectButton className="min-w-0 flex-1">
                      Europe/Berlin
                    </SelectButton>
                  </div>

                  <div className="mt-[15px] flex items-center justify-between">
                    <span className="text-[13px] text-[#55575c]">
                      Only during active hours
                    </span>
                    <Toggle
                      checked={businessDays}
                      onChange={setBusinessDays}
                      compact
                    />
                  </div>
                </section>

                <div className="h-px bg-[#ececee]" />

                <section className="py-[16px]">
                  <h2 className="text-[13px] font-[650] text-[#202124]">
                    Customer capture
                  </h2>

                  <div className="mt-[13px] text-[11px] font-[450] text-[#696b70]">
                    Capture field
                  </div>
                  <SelectButton className="mt-[5px] w-full">
                    Email address
                  </SelectButton>

                  <div className="mt-[14px] space-y-[10px]">
                    <div className="flex items-center justify-between">
                      <span className="text-[13px] text-[#55575c]">
                        Create or update customer
                      </span>
                      <Toggle
                        checked={threadEmails}
                        onChange={setThreadEmails}
                        compact
                      />
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[13px] text-[#55575c]">
                        Preserve social source
                      </span>
                      <Toggle
                        checked={signature}
                        onChange={setSignature}
                        compact
                      />
                    </div>
                  </div>
                </section>

                <div className="h-px bg-[#ececee]" />

                <section className="py-[16px]">
                  <div className="flex items-center justify-between">
                    <h2 className="text-[13px] font-[650] text-[#202124]">
                      Stop conditions
                    </h2>
                    <SmallIconButton label="Add exit criteria">
                      <Plus className="h-[13px] w-[13px]" strokeWidth={1.8} />
                    </SmallIconButton>
                  </div>

                  <div className="mt-[11px] flex h-[31px] items-center gap-[8px] px-[5px] text-[13px] text-[#34363a]">
                    <span className="flex h-[21px] w-[21px] items-center justify-center rounded-[6px] border border-[#e1e2e4] bg-white">
                      <MessageCircle
                        className="h-[12px] w-[12px] text-[#6b6d72]"
                        strokeWidth={1.7}
                      />
                    </span>
                    Email captured
                  </div>
                </section>

                <div className="mt-auto pt-[90px]">
                  <div className="mb-[7px] text-[11px] text-[#818388]">
                    Helpful resources
                  </div>
                  <a
                    href="#"
                    className="block rounded-[9px] border border-[#e1e2e4] bg-white p-[10px] shadow-[0_1px_2px_rgba(0,0,0,.02)] hover:bg-[#fafafa]"
                  >
                    <div className="flex items-center gap-[8px]">
                      <span className="flex h-[22px] w-[22px] items-center justify-center rounded-[6px] border border-[#dfe1e4]">
                        <BookOpen
                          className="h-[12px] w-[12px] text-[#686a6f]"
                          strokeWidth={1.7}
                        />
                      </span>
                      <span className="text-[13px] font-[500] text-[#34363a]">
                        Automation guide
                      </span>
                    </div>
                    <p className="mt-[7px] text-[11px] leading-[15px] text-[#696b70]">
                      Learn how to turn comments and DMs into identified customers and relationship context
                    </p>
                  </a>
                </div>
              </div>
            </aside>
          </div>
          ) : activeTab === "recipients" ? (
            <RecipientsView />
          ) : (
            <SettingsView />
          )}
        </main>
      </div>

      <AddAutomationStepModal
        open={stepPickerOpen}
        onClose={() => {
          setStepPickerOpen(false);
          setPendingInsert(null);
        }}
        onSelect={handleSelectStep}
      />
    </div>
  );
}