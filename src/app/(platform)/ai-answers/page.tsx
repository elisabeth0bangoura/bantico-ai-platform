"use client";

import {
  Archive,
  Building2,
  ChevronDown,
  Copy,
  ExternalLink,
  Inbox,
  Mail,
  MapPin,
  MoreHorizontal,
  Paperclip,
  Phone,
  Plus,
  Search,
  Send,
  ShoppingBag,
  Star,
  Tag,
  UsersRound,
} from "lucide-react";
import {
  useMemo,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";

type SocialPlatform =
  | "Instagram"
  | "WhatsApp"
  | "Facebook"
  | "LinkedIn"
  | "Discord"
  | "Telegram"
  | "X"
  | "Email";

type RelationshipStage =
  | "Follower"
  | "Engaged"
  | "Prospect"
  | "Customer"
  | "Repeat customer"
  | "VIP"
  | "Creator"
  | "Partner";

type Message = {
  id: string;
  sender: "me" | "contact";
  body: string;
  time: string;
};

type Conversation = {
  id: string;
  name: string;
  handle: string;
  platform: SocialPlatform;
  stage: RelationshipStage;
  preview: string;
  lastMessageAt: string;
  unread: number;
  waitingForReply?: boolean;
  archived?: boolean;
  email: string;
  phone: string;
  company: string;
  location: string;
  followerCount: string;
  followingCount: string;
  totalOrders: number;
  totalSpent: string;
  website: string;
  firstContact: string;
  lastReply: string;
  followUps: string[];
  notes: string[];
  activity: string[];
  tags: string[];
  messages: Message[];
};

const BRAND_FETCH_CLIENT_ID = "1idHhyM4UatCQKFblcg";

const PLATFORM_DOMAINS: Record<SocialPlatform, string> = {
  Instagram: "instagram.com",
  WhatsApp: "whatsapp.com",
  Facebook: "facebook.com",
  LinkedIn: "linkedin.com",
  Discord: "discord.com",
  Telegram: "telegram.org",
  X: "x.com",
  Email: "gmail.com",
};

const INITIAL_CONVERSATIONS: Conversation[] = [
  {
    id: "maya",
    name: "Maya Chen",
    handle: "@mayamakes",
    platform: "Instagram",
    stage: "Prospect",
    preview: "Yes, I would be interested in seeing the wholesale options.",
    lastMessageAt: "2m",
    unread: 2,
    waitingForReply: true,
    email: "maya@mayastudio.co",
    phone: "",
    company: "Maya Studio",
    location: "Berlin, Germany",
    followerCount: "12.8K",
    followingCount: "642",
    totalOrders: 0,
    totalSpent: "€0",
    website: "mayastudio.co",
    firstContact: "12 Jul 2026",
    lastReply: "2 minutes ago",
    followUps: ["Send wholesale catalogue", "Follow up on Friday", "Invite to wholesale program"],
    notes: ["Interested in wholesale pricing.", "Owns a small fashion brand.", "Asked about minimum order quantities.", "High buying intent."],
    activity: ["Asked about wholesale pricing", "Received wholesale information", "Replied with interest", "Tagged as Prospect"],
    tags: ["Wholesale", "High intent", "Instagram"],
    messages: [
      {
        id: "m1",
        sender: "contact",
        body: "Hi! I saw the new collection and wanted to ask whether you offer wholesale pricing.",
        time: "10:12",
      },
      {
        id: "m2",
        sender: "me",
        body: "Yes, we do. I can send you our wholesale options and minimum order quantities.",
        time: "10:18",
      },
      {
        id: "m3",
        sender: "contact",
        body: "Perfect. Yes, I would be interested in seeing the wholesale options.",
        time: "10:24",
      },
    ],
  },
  {
    id: "daniel",
    name: "Daniel Weber",
    handle: "+49 151 234567",
    platform: "WhatsApp",
    stage: "Customer",
    preview: "Can you confirm the delivery date for the bulk order?",
    lastMessageAt: "18m",
    unread: 1,
    waitingForReply: true,
    email: "daniel@nordlichthome.de",
    phone: "+49 151 234567",
    company: "Nordlicht Home",
    location: "Hamburg, Germany",
    followerCount: "—",
    followingCount: "—",
    totalOrders: 3,
    totalSpent: "€2,480",
    website: "nordlichthome.de",
    firstContact: "4 Mar 2026",
    lastReply: "18 minutes ago",
    followUps: ["Confirm delivery date", "Send updated invoice"],
    notes: ["Prefers WhatsApp for delivery updates.", "Usually places bulk orders."],
    activity: ["Placed third order", "Requested delivery confirmation", "Moved to Customer"],
    tags: ["Customer", "Bulk order", "WhatsApp"],
    messages: [
      {
        id: "d1",
        sender: "contact",
        body: "Can you confirm the delivery date for the bulk order?",
        time: "09:58",
      },
    ],
  },
  {
    id: "sofia",
    name: "Sofia Martinez",
    handle: "sofia-martinez",
    platform: "LinkedIn",
    stage: "Partner",
    preview: "Thursday afternoon works for me.",
    lastMessageAt: "1h",
    unread: 0,
    email: "sofia@lumacommerce.com",
    phone: "",
    company: "Luma Commerce",
    location: "Madrid, Spain",
    followerCount: "4.2K",
    followingCount: "918",
    totalOrders: 0,
    totalSpent: "€0",
    website: "lumacommerce.com",
    firstContact: "8 Jul 2026",
    lastReply: "1 hour ago",
    followUps: ["Send partnership deck", "Confirm Thursday meeting"],
    notes: ["Potential creator campaign partner.", "Interested in a short partnership call."],
    activity: ["Discussed creator campaign", "Agreed to Thursday call", "Tagged as Partner"],
    tags: ["Partner", "Campaign", "LinkedIn"],
    messages: [
      {
        id: "s1",
        sender: "me",
        body: "Would Thursday afternoon work for a short partnership call?",
        time: "Yesterday",
      },
      {
        id: "s2",
        sender: "contact",
        body: "Thursday afternoon works for me.",
        time: "11:04",
      },
    ],
  },
  {
    id: "noah",
    name: "Noah Brooks",
    handle: "noah.b",
    platform: "Discord",
    stage: "Creator",
    preview: "I would love to collaborate after the launch.",
    lastMessageAt: "3h",
    unread: 0,
    email: "noah@northstar.community",
    phone: "",
    company: "Northstar Community",
    location: "London, UK",
    followerCount: "28.6K",
    followingCount: "1.1K",
    totalOrders: 0,
    totalSpent: "€0",
    website: "northstar.community",
    firstContact: "1 Jul 2026",
    lastReply: "3 hours ago",
    followUps: ["Revisit collaboration after launch"],
    notes: ["Runs a creator community.", "Interested in collaborating after product launch."],
    activity: ["Requested creator collaboration", "Added to Creator segment"],
    tags: ["Creator", "Community", "Discord"],
    messages: [
      {
        id: "n1",
        sender: "contact",
        body: "I would love to collaborate after the launch.",
        time: "08:41",
      },
    ],
  },
  {
    id: "priya",
    name: "Priya Shah",
    handle: "priya-shah",
    platform: "Facebook",
    stage: "Repeat customer",
    preview: "Can I reorder the same bundle as last month?",
    lastMessageAt: "Yesterday",
    unread: 0,
    email: "priya@example.com",
    phone: "",
    company: "",
    location: "Manchester, UK",
    followerCount: "1.9K",
    followingCount: "530",
    totalOrders: 6,
    totalSpent: "€684",
    website: "",
    firstContact: "18 Jan 2026",
    lastReply: "Yesterday",
    followUps: ["Confirm repeat order", "Offer VIP discount"],
    notes: ["Frequently reorders the same bundle.", "Good candidate for the VIP program."],
    activity: ["Requested repeat order", "Completed sixth purchase", "Tagged as VIP candidate"],
    tags: ["Repeat customer", "VIP candidate", "Facebook"],
    messages: [
      {
        id: "p1",
        sender: "contact",
        body: "Can I reorder the same bundle as last month?",
        time: "Yesterday",
      },
    ],
  },
  {
    id: "jordan",
    name: "Jordan Lee",
    handle: "@jordanlee",
    platform: "X",
    stage: "Creator",
    preview: "Do you have an affiliate program?",
    lastMessageAt: "Mon",
    unread: 0,
    archived: true,
    email: "hello@jordancreative.co",
    phone: "",
    company: "Jordan Creative",
    location: "New York, USA",
    followerCount: "43.1K",
    followingCount: "790",
    totalOrders: 0,
    totalSpent: "€0",
    website: "jordancreative.co",
    firstContact: "29 Jun 2026",
    lastReply: "Monday",
    followUps: ["Send affiliate program details"],
    notes: ["Asked about affiliate opportunities.", "Large audience and strong engagement."],
    activity: ["Mentioned the brand publicly", "Asked about affiliate program", "Tagged as Creator"],
    tags: ["Creator", "Affiliate", "X"],
    messages: [
      {
        id: "j1",
        sender: "contact",
        body: "Do you have an affiliate program?",
        time: "Monday",
      },
    ],
  },
];

function PlatformLogo({
  platform,
  size = 22,
}: {
  platform: SocialPlatform;
  size?: number;
}) {
  const domain = PLATFORM_DOMAINS[platform];

  return (
    <div
      className="flex shrink-0 items-center justify-center overflow-hidden"
      style={{
        width: size,
        height: size,
        borderRadius: "30%",
      }}
    >
      <img
        src={`https://cdn.brandfetch.io/domain/${domain}/w/${size * 2}/h/${size * 2}?c=${BRAND_FETCH_CLIENT_ID}`}
        alt={`${platform} logo`}
        width={size}
        height={size}
        loading="lazy"
        className="block h-full w-full object-cover"
      />
    </div>
  );
}

function ContactAvatar({
  name,
  platform,
}: {
  name: string;
  platform: SocialPlatform;
}) {
  const initials = name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("");

  return (
    <div className="relative mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#efefef] text-[11px] font-semibold text-[#5e5e5e]">
      {initials}
      <span className="absolute -bottom-[7px] -right-[2px] flex h-[20px] w-[20px] items-center justify-center">
        <PlatformLogo platform={platform} size={18} />
      </span>
    </div>
  );
}


function DetailField({
  label,
  icon,
  children,
}: {
  label: string;
  icon: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-[28px] w-full items-start">
      <div className="flex h-[28px] w-[128px] shrink-0 items-center">
        <div className="flex min-w-0 items-center gap-1 text-[12px] font-medium text-[#8b8b8b]">
          <span className="flex h-5 w-5 shrink-0 items-center justify-center text-[#8b8b8b]">
            {icon}
          </span>
          <span className="truncate">{label}</span>
        </div>
      </div>

      <div className="group/detail-field relative min-h-[28px] min-w-0 flex-1">
        <div className="flex min-h-[28px] w-full items-center rounded-[6px] px-[11px] py-1 text-[13px] leading-5 text-[#353535] transition-colors hover:bg-black/[0.04]">
          <div className="min-w-0 flex-1">{children}</div>

          <button
            type="button"
            aria-label={`Copy ${label}`}
            className="ml-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] text-[#9b9b9b] opacity-0 transition-opacity hover:bg-black/[0.05] group-hover/detail-field:opacity-100"
          >
            <Copy className="h-[12px] w-[12px]" strokeWidth={1.7} />
          </button>
        </div>
      </div>
    </div>
  );
}

export default function BanticoSocialInbox() {
  const [query, setQuery] = useState("");
  const [conversations, setConversations] = useState(INITIAL_CONVERSATIONS);
  const [activeId, setActiveId] = useState(INITIAL_CONVERSATIONS[0].id);
  const [composerValue, setComposerValue] = useState("");

  const visibleConversations = useMemo(() => {
    const normalized = query.trim().toLowerCase();

    return conversations.filter((conversation) => {
      const matchesQuery =
        !normalized ||
        [
          conversation.name,
          conversation.handle,
          conversation.platform,
          conversation.stage,
          conversation.preview,
        ]
          .join(" ")
          .toLowerCase()
          .includes(normalized);

      return matchesQuery && !conversation.archived;
    });
  }, [conversations, query]);

  const activeConversation =
    conversations.find((conversation) => conversation.id === activeId) ??
    conversations[0];

  function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const clean = composerValue.trim();
    if (!clean || !activeConversation) return;

    setConversations((current) =>
      current.map((conversation) =>
        conversation.id === activeConversation.id
          ? {
              ...conversation,
              preview: clean,
              lastMessageAt: "Now",
              unread: 0,
              waitingForReply: false,
              messages: [
                ...conversation.messages,
                {
                  id: `message-${Date.now()}`,
                  sender: "me",
                  body: clean,
                  time: "Now",
                },
              ],
            }
          : conversation,
      ),
    );

    setComposerValue("");
  }

  if (!activeConversation) return null;

  return (
    <div
      className="relative flex h-full min-h-0 w-full overflow-hidden bg-white text-[#2d2d2d] antialiased"
      style={{
        fontFamily:
          '"OpenRunde","Inter",ui-sans-serif,system-ui,sans-serif',
        letterSpacing: "-0.015em",
      }}
    >
      {/* Lightfield-style people panel: filters now live in the main shell */}
      <aside className="flex w-[350px] shrink-0 flex-col border-r-[0.5px] border-[#dedede] bg-white">
        <div className="flex h-[44px] w-full items-center justify-between px-[14px]">
          <div className="flex min-w-[140px] flex-1 items-center gap-1.5">
            <div className="flex h-6 min-w-0 items-center gap-1.5 px-[2px] text-[15px] font-medium text-[#303030]">
              <Inbox
                className="h-[18px] w-[18px] shrink-0"
                strokeWidth={1.7}
              />
              <span className="truncate leading-5">Inbox</span>
            </div>
          </div>

          <button
            type="button"
            aria-label="New conversation"
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] text-[#555555] hover:bg-black/[0.045]"
          >
            <Plus
              className="h-[18px] w-[18px]"
              strokeWidth={1.7}
            />
          </button>
        </div>

        <div className="px-2 pb-2">
          <div className="flex h-8 items-center rounded-[6px] border-[0.5px] border-[#dedede] bg-white px-2">
            <Search className="h-[14px] w-[14px] shrink-0 text-[#8a8a8a]" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search conversations"
              className="min-w-0 flex-1 bg-transparent px-2 text-[12px] outline-none placeholder:text-[#aaaaaa]"
            />
          </div>
        </div>

        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-2 pb-4 pt-2">
          <div className="flex h-5 items-center px-[10px] text-[11px] text-[#999999]">
            People
          </div>

          <div className="flex flex-col gap-px">
            {visibleConversations.map((conversation) => {
              const active =
                conversation.id === activeConversation.id;

              return (
                <button
                  key={conversation.id}
                  type="button"
                  onClick={() => {
                    setActiveId(conversation.id);
                    setConversations((current) =>
                      current.map((item) =>
                        item.id === conversation.id
                          ? { ...item, unread: 0 }
                          : item,
                      ),
                    );
                  }}
                  className={[
                    "group flex min-h-[76px] w-full items-start gap-3 rounded-[8px] px-3 py-2.5 text-left",
                    active
                      ? "bg-[#efefef]"
                      : "hover:bg-[#f5f5f5]",
                  ].join(" ")}
                >
                  <ContactAvatar
                    name={conversation.name}
                    platform={conversation.platform}
                  />

                  <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 items-center gap-2 leading-5">
                      <span className="truncate text-[14px] font-medium text-[#333333]">
                        {conversation.name}
                      </span>
                      <span className="ml-auto shrink-0 text-[11px] text-[#9c9c9c]">
                        {conversation.lastMessageAt}
                      </span>
                    </div>

                    <div className="mt-0.5 flex min-w-0 items-center gap-1.5 leading-4">
                      <span className="truncate text-[12px] text-[#969696]">
                        {conversation.platform}
                      </span>
                      <span className="text-[9px] text-[#b5b5b5]">
                        •
                      </span>
                      <span className="truncate text-[12px] text-[#969696]">
                        {conversation.handle}
                      </span>
                    </div>

                    <div className="mt-1 flex min-w-0 items-center gap-2 leading-4">
                      <span
                        className={[
                          "block min-w-0 flex-1 truncate text-[12px]",
                          conversation.unread
                            ? "font-medium text-[#454545]"
                            : "text-[#7f7f7f]",
                        ].join(" ")}
                      >
                        {conversation.preview}
                      </span>

                      {conversation.unread ? (
                        <span className="ml-auto flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-[#8677FF] px-1 text-[9px] font-semibold text-white">
                          {conversation.unread}
                        </span>
                      ) : null}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </aside>

      {/* Flexible conversation panel */}
      <main className="flex min-w-[560px] flex-1 flex-col border-r-[0.5px] border-[#dedede] bg-white">
        {/* Exact Lightfield-style top bar height: 44px */}
        <header className="flex h-[58px] shrink-0 items-center justify-between border-b-[0.5px] border-[#dedede] px-[14px]">
          <div className="flex min-w-0 items-center gap-2">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#efefef] text-[10px] font-semibold text-[#5e5e5e]">
              {activeConversation.name
                .split(" ")
                .filter(Boolean)
                .slice(0, 2)
                .map((part) => part[0]?.toUpperCase())
                .join("")}
            </div>

            <div className="min-w-0 py-1">
              <div className="flex items-center gap-2">
                <span className="truncate text-[15px] font-medium text-[#303030]">
                  {activeConversation.name}
                </span>
                <span className="rounded-[5px] bg-[#f1f1f1] px-1.5 py-0.5 text-[10px] font-medium text-[#666666]">
                  {activeConversation.stage}
                </span>
              </div>

              <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-[#919191]">
            
                <span>{activeConversation.platform}</span>
                <span>•</span>
                <span>{activeConversation.handle}</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-label="Star conversation"
              className="flex h-6 w-6 items-center justify-center rounded-[6px] text-[#777777] hover:bg-black/[0.045]"
            >
              <Star className="h-[15px] w-[15px]" strokeWidth={1.7} />
            </button>
            <button
              type="button"
              aria-label="Archive conversation"
              className="flex h-6 w-6 items-center justify-center rounded-[6px] text-[#777777] hover:bg-black/[0.045]"
            >
              <Archive className="h-[15px] w-[15px]" strokeWidth={1.7} />
            </button>
            <button
              type="button"
              aria-label="More actions"
              className="flex h-6 w-6 items-center justify-center rounded-[6px] text-[#777777] hover:bg-black/[0.045]"
            >
              <MoreHorizontal className="h-[15px] w-[15px]" strokeWidth={1.7} />
            </button>
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto bg-white px-6 py-5">
          <div className="mx-auto flex w-full max-w-[680px] flex-col gap-4">
            <div className="flex items-center justify-center">
              <span className="rounded-full border-[0.5px] border-[#dedede] bg-white px-3 py-1 text-[10px] text-[#999999]">
                Today
              </span>
            </div>

            {activeConversation.messages.map((message) => (
              <div
                key={message.id}
                className={[
                  "flex",
                  message.sender === "me"
                    ? "justify-end"
                    : "justify-start",
                ].join(" ")}
              >
                <div
                  className={[
                    "max-w-[72%] rounded-[10px] px-3.5 py-3 text-[14px] leading-[21px]",
                    message.sender === "me"
                      ? "bg-[#8677FF] text-white"
                      : "border-[0.5px] border-[#dedede] bg-white text-[#3f3f3f]",
                  ].join(" ")}
                >
                  <p>{message.body}</p>
                  <div
                    className={[
                      "mt-1 text-right text-[10px]",
                      message.sender === "me"
                        ? "text-white/70"
                        : "text-[#aaaaaa]",
                    ].join(" ")}
                  >
                    {message.time}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="shrink-0 border-t-[0.5px] border-[#dedede] bg-white p-[10px]">
          <form
            onSubmit={sendMessage}
            className="mx-auto w-full max-w-[680px] rounded-[10px] border-[0.5px] border-[#dedede] bg-white p-[8px] shadow-[0_2px_10px_rgba(0,0,0,0.055)]"
          >
            <textarea
              value={composerValue}
              onChange={(event) => setComposerValue(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }
              }}
              rows={2}
              placeholder={`Message ${activeConversation.name} on ${activeConversation.platform}`}
              className="block max-h-[120px] min-h-[48px] w-full resize-none bg-transparent px-1 py-1 text-[14px] leading-[21px] outline-none placeholder:text-[#aaaaaa]"
            />

            <div className="mt-1 flex h-7 items-center justify-between">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  aria-label="Attach file"
                  className="flex h-7 w-7 items-center justify-center rounded-[6px] text-[#666666] hover:bg-black/[0.045]"
                >
                  <Paperclip className="h-[16px] w-[16px]" strokeWidth={1.7} />
                </button>

                <button
                  type="button"
                  className="flex h-7 items-center gap-1.5 rounded-[6px] px-2 text-[11px] text-[#666666] hover:bg-black/[0.045]"
                >
                  <PlatformLogo
                    platform={activeConversation.platform}
                    size={17}
                  />
                  {activeConversation.platform}
                  <ChevronDown className="h-3 w-3" />
                </button>
              </div>

              <button
                type="submit"
                disabled={!composerValue.trim()}
                className="flex h-7 items-center gap-1.5 rounded-[6px] bg-[#282828] px-2.5 text-[11px] font-medium text-white hover:bg-black disabled:cursor-default disabled:bg-[#eeeeee] disabled:text-[#b5b5b5]"
              >
                <Send className="h-[13px] w-[13px]" />
                Send
              </button>
            </div>
          </form>
        </div>
      </main>

      <aside className="m-2 ml-0 flex w-[450px] shrink-0 flex-col overflow-hidden rounded-[12px] border border-black/[0.08] bg-white">
          <div className="flex h-[44px] w-full shrink-0 items-center justify-between border-b border-black/[0.055] px-[12px]">
            <div className="flex min-w-[140px] flex-1 items-center gap-1.5">
              <div className="flex min-w-0 items-center gap-1">
                <div className="flex h-6 min-w-[24px] max-w-[260px] items-center gap-1.5 rounded-[6px] px-[2px] text-[14px] font-medium text-[#333333]">
                  <span className="flex h-[14px] w-[14px] shrink-0 items-center justify-center rounded-full bg-[#d8d8d8] text-[6px] font-semibold text-white">
                    {activeConversation.name
                      .split(" ")
                      .filter(Boolean)
                      .slice(0, 2)
                      .map((part) => part[0]?.toUpperCase())
                      .join("")}
                  </span>
                  <span className="min-w-0 truncate leading-5">
                    {activeConversation.name}
                  </span>
                </div>
              </div>

              <button
                type="button"
                aria-label="More person actions"
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] text-[#555555] hover:bg-black/[0.045]"
              >
                <MoreHorizontal
                  className="h-[16px] w-[16px]"
                  strokeWidth={1.7}
                />
              </button>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                aria-label="Copy profile link"
                className="flex h-7 w-7 items-center justify-center rounded-[6px] text-[#555555] hover:bg-black/[0.045]"
              >
                <ExternalLink
                  className="h-[16px] w-[16px]"
                  strokeWidth={1.7}
                />
              </button>

            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
            <div className="flex min-h-0 flex-1 flex-col px-[28px] pb-8 pt-[30px]">
              <div className="mb-7 max-w-full">
                <div className="flex flex-row items-center gap-4">
                  <div className="relative flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-full bg-[#d8d8d8] text-[15px] font-medium text-white">
                    {activeConversation.name
                      .split(" ")
                      .filter(Boolean)
                      .slice(0, 2)
                      .map((part) => part[0]?.toUpperCase())
                      .join("")}

                    <span className="absolute -bottom-[2px] -right-[2px] flex h-[22px] w-[22px] items-center justify-center">
                      <PlatformLogo
                        platform={activeConversation.platform}
                        size={22}
                      />
                    </span>
                  </div>

                  <div className="flex min-w-0 flex-1 flex-col justify-center">
                    <h2 className="break-words text-[26px] font-medium leading-[30px] text-[#292929]">
                      {activeConversation.name}
                    </h2>

                    <div className="mt-1 flex min-w-0 flex-row items-center gap-1.5 text-[12px] text-[#8c8c8c]">
                      <span className="truncate">
                        {activeConversation.handle}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex flex-col space-y-[8px]">
                <DetailField
                  label="Name"
                  icon={<UsersRound className="h-[14px] w-[14px]" />}
                >
                  <span className="truncate">
                    {activeConversation.name}
                  </span>
                </DetailField>

                <DetailField
                  label="Email addresses"
                  icon={<Mail className="h-[14px] w-[14px]" />}
                >
                  {activeConversation.email ? (
                    <a
                      href={`mailto:${activeConversation.email}`}
                      className="truncate underline decoration-[#c9c9c9] decoration-[0.5px] underline-offset-[2.5px] hover:opacity-60"
                    >
                      {activeConversation.email}
                    </a>
                  ) : (
                    <span className="text-[#a0a0a0]">Set email address</span>
                  )}
                </DetailField>

                <DetailField
                  label="Phone numbers"
                  icon={<Phone className="h-[14px] w-[14px]" />}
                >
                  <span
                    className={
                      activeConversation.phone
                        ? "text-[#353535]"
                        : "text-[#a0a0a0]"
                    }
                  >
                    {activeConversation.phone || "Set phone number"}
                  </span>
                </DetailField>

                <DetailField
                  label="Company"
                  icon={<Building2 className="h-[14px] w-[14px]" />}
                >
                  <span
                    className={
                      activeConversation.company
                        ? "text-[#353535]"
                        : "text-[#a0a0a0]"
                    }
                  >
                    {activeConversation.company || "Set company"}
                  </span>
                </DetailField>

                <DetailField
                  label="Location"
                  icon={<MapPin className="h-[14px] w-[14px]" />}
                >
                  <span>{activeConversation.location}</span>
                </DetailField>

                <DetailField
                  label="Relationship"
                  icon={<UsersRound className="h-[14px] w-[14px]" />}
                >
                  <span className="inline-flex h-5 items-center rounded-[5px] bg-[#eeeeee] px-2 text-[11px] font-medium text-[#555555]">
                    {activeConversation.stage}
                  </span>
                </DetailField>

                <DetailField
                  label="Followers"
                  icon={<UsersRound className="h-[14px] w-[14px]" />}
                >
                  <span>{activeConversation.followerCount}</span>
                </DetailField>

                <DetailField
                  label="Following"
                  icon={<UsersRound className="h-[14px] w-[14px]" />}
                >
                  <span>{activeConversation.followingCount}</span>
                </DetailField>

                <DetailField
                  label="Orders"
                  icon={<ShoppingBag className="h-[14px] w-[14px]" />}
                >
                  <span>{activeConversation.totalOrders}</span>
                </DetailField>

                <DetailField
                  label="Total spent"
                  icon={<ShoppingBag className="h-[14px] w-[14px]" />}
                >
                  <span>{activeConversation.totalSpent}</span>
                </DetailField>

                <DetailField
                  label="Tags"
                  icon={<Tag className="h-[14px] w-[14px]" />}
                >
                  <div className="flex flex-wrap gap-1">
                    {activeConversation.tags.map((tag) => (
                      <span
                        key={tag}
                        className="inline-flex h-5 items-center rounded-[5px] bg-[#eeeeee] px-2 text-[10px] text-[#555555]"
                      >
                        {tag}
                      </span>
                    ))}
                  </div>
                </DetailField>
              </div>

              
              <div className="mb-4 mt-10 grid grid-cols-2 gap-2.5">
                {[
                  ["Followers", activeConversation.followerCount],
                  ["Following", activeConversation.followingCount],
                  ["Orders", String(activeConversation.totalOrders)],
                  ["Total spent", activeConversation.totalSpent],
                ].map(([label, value]) => (
                  <div key={label} className="rounded-[8px]  bg-[#fafafa] px-3.5 py-3">
                    <div className="text-[11px] text-[#8d8d8d]">{label}</div>
                    <div className="mt-1 text-[16px] font-medium text-[#303030]">{value}</div>
                  </div>
                ))}
              </div>

              <DetailField label="Website" icon={<ExternalLink className="h-[15px] w-[15px]" />}>
                <span className={activeConversation.website ? "text-[#353535]" : "text-[#a0a0a0]"}>
                  {activeConversation.website || "Set website"}
                </span>
              </DetailField>

              <DetailField label="First contact" icon={<Inbox className="h-[15px] w-[15px]" />}>
                <span>{activeConversation.firstContact}</span>
              </DetailField>

              <DetailField label="Last reply" icon={<Send className="h-[15px] w-[15px]" />}>
                <span>{activeConversation.lastReply}</span>
              </DetailField>

              <div className="mt-8 border-t border-black/[0.06] pt-5">
                <div className="mb-3 flex items-center justify-between">
                  <h3 className="text-[13px] font-medium text-[#383838]">Follow-ups</h3>
                  <button type="button" className="flex h-7 items-center gap-1 rounded-[6px] px-2 text-[12px] text-[#666666] hover:bg-black/[0.04]">
                    <Plus className="h-[14px] w-[14px]" /> Add
                  </button>
                </div>
                <div className="space-y-2">
                  {activeConversation.followUps.map((followUp) => (
                    <label key={followUp} className="flex items-start gap-2.5 rounded-[7px] px-2 py-2 text-[13px] text-[#4b4b4b] hover:bg-black/[0.03]">
                      <input type="checkbox" className="mt-[2px] h-4 w-4 rounded border-[#cfcfcf]" />
                      <span>{followUp}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="mt-7 border-t border-black/[0.06] pt-5">
                <div className="mb-3 flex items-center justify-between">
                  <h3 className="text-[13px] font-medium text-[#383838]">Notes</h3>
                  <button type="button" className="flex h-7 items-center gap-1 rounded-[6px] px-2 text-[12px] text-[#666666] hover:bg-black/[0.04]">
                    <Plus className="h-[14px] w-[14px]" /> Add
                  </button>
                </div>
                <div className="space-y-2">
                  {activeConversation.notes.map((note) => (
                    <div key={note} className="rounded-[7px] bg-[#fafafa] px-3 py-2.5 text-[13px] leading-[19px] text-[#555555]">{note}</div>
                  ))}
                </div>
              </div>

              <div className="mt-7 border-t border-black/[0.06] pt-5">
                <h3 className="mb-4 text-[13px] font-medium text-[#383838]">Activity</h3>
                <div className="relative space-y-4 pl-6">
                  <div className="absolute bottom-2 left-[7px] top-2 w-px bg-[#e4e4e4]" />
                  {activeConversation.activity.map((item, index) => (
                    <div key={`${item}-${index}`} className="relative text-[13px] leading-[18px] text-[#555555]">
                      <span className="absolute -left-6 top-[3px] h-3.5 w-3.5 rounded-full border-2 border-white bg-[#d7d7d7]" />
                      {item}
                    </div>
                  ))}
                </div>
              </div>

              <div className="mt-7 border-t-[0.5px] border-[#dedede] py-4">
                <button
                  type="button"
                  className="flex h-8 w-full items-center justify-between rounded-[6px] px-2 text-[12px] font-medium text-[#444444] hover:bg-black/[0.04]"
                >
                  <span>Recent conversations</span>
                  <ChevronDown className="h-[14px] w-[14px]" />
                </button>

                <button
                  type="button"
                  className="mt-1 flex h-8 w-full items-center justify-between rounded-[6px] px-2 text-[12px] font-medium text-[#444444] hover:bg-black/[0.04]"
                >
                  <span>User notes</span>
                  <ChevronDown className="h-[14px] w-[14px]" />
                </button>
              </div>
            </div>
          </div>
        </aside>
    </div>
  );
}