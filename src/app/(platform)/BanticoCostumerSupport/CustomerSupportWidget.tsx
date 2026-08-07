"use client";

import {
  type FormEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  type Timestamp,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import {
  onAuthStateChanged,
  type User,
} from "firebase/auth";

import { auth, db } from "@/lib/firebaseClient";
import { Message } from "reicon-react";

type SupportTab =
  | "home"
  | "messages"
  | "tickets"
  | "help"
  | "tasks";

type SupportMessage = {
  id: string;
  senderId: string;
  senderType: "user" | "support";
  message: string;
  createdAt?: Timestamp | null;
};

type SupportConversation = {
  id: string;
  userId: string;
  status: "open" | "waiting_for_customer" | "resolved";
  unreadByUser?: boolean;
  updatedAt?: Timestamp | null;
};

const HELP_ARTICLES = [
  "How to connect your Reddit account",
  "How opportunity tracking works",
  "Adding someone to Relationships",
  "Using Bantico Watchlists",
];

function formatMessageTime(timestamp?: Timestamp | null) {
  if (!timestamp) return "";

  return new Intl.DateTimeFormat(undefined, {
    hour: "2-digit",
    minute: "2-digit",
  }).format(timestamp.toDate());
}

function LauncherIcon() {
  return (
   <Message size={24} weight="Filled" />

  );
}

function CloseIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="h-[18px] w-[18px]"
    >
      <path
        d="m7 7 10 10M17 7 7 17"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

function BackIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="h-[19px] w-[19px]"
    >
      <path
        d="m15 18-6-6 6-6"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ChevronRightIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="h-[17px] w-[17px]"
    >
      <path
        d="m9 6 6 6-6 6"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SearchIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="h-[17px] w-[17px]"
    >
      <circle
        cx="11"
        cy="11"
        r="6.5"
        stroke="currentColor"
        strokeWidth="1.8"
      />

      <path
        d="m16 16 4 4"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

function ArrowUpIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="h-[19px] w-[19px]"
    >
      <path
        d="M12 18V6M7.5 10.5 12 6l4.5 4.5"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ClockIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="h-[14px] w-[14px]"
    >
      <circle
        cx="12"
        cy="12"
        r="8"
        stroke="currentColor"
        strokeWidth="1.7"
      />

      <path
        d="M12 7.5V12l3 2"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function HomeIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="h-[18px] w-[18px]"
    >
      <path
        d="m4 10 8-6 8 6v9a1 1 0 0 1-1 1h-5v-6h-4v6H5a1 1 0 0 1-1-1v-9Z"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function MessagesIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="h-[18px] w-[18px]"
    >
      <path
        d="M5 5h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-7l-5 3v-3H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinejoin="round"
      />

      <path
        d="M7 9h10M7 13h7"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
    </svg>
  );
}

function TicketIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="h-[18px] w-[18px]"
    >
      <path
        d="M4 7h16v3a2 2 0 0 0 0 4v3H4v-3a2 2 0 0 0 0-4V7Z"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function HelpIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="h-[18px] w-[18px]"
    >
      <circle
        cx="12"
        cy="12"
        r="9"
        stroke="currentColor"
        strokeWidth="1.7"
      />

      <path
        d="M9.75 9.2a2.35 2.35 0 1 1 3.35 2.12c-.8.4-1.1.92-1.1 1.68"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
      />

      <path
        d="M12 16.7h.01"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
    </svg>
  );
}

function TasksIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="h-[18px] w-[18px]"
    >
      <rect
        x="4"
        y="4"
        width="14"
        height="14"
        rx="2"
        stroke="currentColor"
        strokeWidth="1.7"
      />

      <path
        d="m8 11 2.1 2.1L14.5 8.7M8 20h10a2 2 0 0 0 2-2V8"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function isCustomerSupportActive() {
  const berlinHour = Number(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/Berlin",
      hour: "2-digit",
      hourCycle: "h23",
    }).format(new Date()),
  );

  return berlinHour >= 8 && berlinHour < 22;
}

function TeamAvatars({
  compact = false,
}: {
  compact?: boolean;
}) {
  const sizeClass = compact
    ? "h-[31px] w-[31px]"
    : "h-[34px] w-[34px]";

  const [isSupportActive, setIsSupportActive] = useState(false);

  useEffect(() => {
    const updateSupportStatus = () => {
      setIsSupportActive(isCustomerSupportActive());
    };

    updateSupportStatus();

    const intervalId = window.setInterval(
      updateSupportStatus,
      60_000,
    );

    return () => {
      window.clearInterval(intervalId);
    };
  }, []);

  return (
    <div className="flex shrink-0 items-center">
      <div className="relative z-30 shrink-0">
        <div
          className={[
            "overflow-hidden rounded-full border-2 border-white bg-[#F0EFFF]",
            sizeClass,
          ].join(" ")}
        >
          <img
            src="/IMG_2451%202.png"
            alt="Elisabeth Bangoura"
            className="h-full w-full object-cover object-center"
          />
        </div>

        <span
          aria-label={
            isSupportActive
              ? "Customer support is active"
              : "Customer support is inactive"
          }
          title={
            isSupportActive
              ? "Customer support is active"
              : "Customer support is inactive"
          }
          className={[
            "absolute bottom-0 right-0 z-40 h-[10px] w-[10px] rounded-full border-2 border-white",
            isSupportActive ? "bg-[#22C55E]" : "bg-[#A3A3A3]",
          ].join(" ")}
        />
      </div>

      <div
        className={[
          "relative z-20 -ml-2 grid place-items-center rounded-full border-2 border-white bg-[#181925] text-[10px] font-semibold text-white ",
          sizeClass,
        ].join(" ")}
      >
        B
      </div>

      <div
        className={[
          "relative z-10 -ml-2 grid place-items-center rounded-full border-2 border-white bg-[#DDD9FF] text-[9px] font-semibold text-[#625CE7] ",
          sizeClass,
        ].join(" ")}
      >
        AI
      </div>
    </div>
  );
}

function NavigationButton({
  label,
  tab,
  activeTab,
  onClick,
  children,
  hasNotification = false,
}: {
  label: string;
  tab: SupportTab;
  activeTab: SupportTab;
  onClick: () => void;
  children: ReactNode;
  hasNotification?: boolean;
}) {
  const isActive = activeTab === tab;

  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        "relative flex min-w-0 flex-1 flex-col items-center justify-center gap-1 px-1 py-2 text-[10px] font-medium transition",
        isActive
          ? "text-[#6E68F1]"
          : "text-[#222228] hover:text-[#6E68F1]",
      ].join(" ")}
    >
      <span
        className={[
          "relative grid h-[26px] w-[30px] place-items-center rounded-[7px]",
          isActive ? "bg-[#F0EFFF]" : "",
        ].join(" ")}
      >
        {children}

        {hasNotification ? (
          <span className="absolute right-[-1px] top-[-2px] h-2.5 w-2.5 rounded-full border-2 border-white bg-[#7A74FF]" />
        ) : null}
      </span>

      <span className="truncate">{label}</span>
    </button>
  );
}

export default function CustomerSupportWidget() {
  const [user, setUser] = useState<User | null>(null);
  const [isAuthLoading, setIsAuthLoading] = useState(true);
  const [isOpen, setIsOpen] = useState(false);
  const [isWidgetMounted, setIsWidgetMounted] = useState(false);
  const [activeTab, setActiveTab] =
    useState<SupportTab>("home");

  const [conversation, setConversation] =
    useState<SupportConversation | null>(null);

  const [messages, setMessages] =
    useState<SupportMessage[]>([]);

  const [message, setMessage] = useState("");
  const [helpSearch, setHelpSearch] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [showPrivacyNotice, setShowPrivacyNotice] =
    useState(true);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    return onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setIsAuthLoading(false);
    });
  }, []);

  useEffect(() => {
    if (!user) {
      setConversation(null);
      return;
    }

    const conversationsReference = collection(
      db,
      "BanticoTeam",
      "customer_support",
      "conversations",
    );

    const conversationQuery = query(
      conversationsReference,
      where("userId", "==", user.uid),
      limit(20),
    );

    return onSnapshot(
      conversationQuery,
      (snapshot) => {
        const conversations = snapshot.docs.map(
          (conversationDocument) =>
            ({
              id: conversationDocument.id,
              ...conversationDocument.data(),
            }) as SupportConversation,
        );

        conversations.sort((first, second) => {
          const firstTime =
            first.updatedAt?.toDate().getTime() ?? 0;

          const secondTime =
            second.updatedAt?.toDate().getTime() ?? 0;

          return secondTime - firstTime;
        });

        setConversation(conversations[0] ?? null);
      },
      (error) => {
        console.error(
          "Could not load customer-support conversation:",
          error,
        );
      },
    );
  }, [user]);

  useEffect(() => {
    if (!conversation?.id) {
      setMessages([]);
      return;
    }

    const messagesReference = collection(
      db,
      "BanticoTeam",
      "customer_support",
      "conversations",
      conversation.id,
      "messages",
    );

    const messagesQuery = query(
      messagesReference,
      orderBy("createdAt", "asc"),
    );

    return onSnapshot(
      messagesQuery,
      (snapshot) => {
        const nextMessages = snapshot.docs.map(
          (messageDocument) =>
            ({
              id: messageDocument.id,
              ...messageDocument.data(),
            }) as SupportMessage,
        );

        setMessages(nextMessages);
      },
      (error) => {
        console.error(
          "Could not load customer-support messages:",
          error,
        );
      },
    );
  }, [conversation?.id]);

  useEffect(() => {
    if (
      !isOpen ||
      activeTab !== "messages" ||
      !conversation?.id ||
      !conversation.unreadByUser
    ) {
      return;
    }

    const conversationReference = doc(
      db,
      "BanticoTeam",
      "customer_support",
      "conversations",
      conversation.id,
    );

    void updateDoc(conversationReference, {
      unreadByUser: false,
    }).catch((error) => {
      console.error(
        "Could not mark support conversation as read:",
        error,
      );
    });
  }, [
    activeTab,
    conversation?.id,
    conversation?.unreadByUser,
    isOpen,
  ]);

  useEffect(() => {
    if (!isOpen || activeTab !== "messages") return;

    const frame = window.requestAnimationFrame(() => {
      messagesEndRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "end",
      });
    });

    return () => {
      window.cancelAnimationFrame(frame);
    };
  }, [activeTab, isOpen, messages]);

  async function handleSubmit(
    event: FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();

    const trimmedMessage = message.trim();

    if (!user || !trimmedMessage || isSending) return;

    setIsSending(true);

    try {
      const batch = writeBatch(db);

      if (!conversation) {
        const conversationsReference = collection(
          db,
          "BanticoTeam",
          "customer_support",
          "conversations",
        );

        const conversationReference = doc(
          conversationsReference,
        );

        const messageReference = doc(
          collection(
            conversationReference,
            "messages",
          ),
        );

        batch.set(conversationReference, {
          userId: user.uid,
          workspaceId: null,
          userName:
            user.displayName?.trim() ||
            user.email?.split("@")[0] ||
            "Bantico user",
          userEmail: user.email ?? "",
          subject: "Bantico support conversation",
          category: "question",
          status: "open",
          lastMessage: trimmedMessage,
          unreadByTeam: true,
          unreadByUser: false,
          currentPage: window.location.pathname,
          browser: window.navigator.userAgent,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        batch.set(messageReference, {
          senderId: user.uid,
          senderType: "user",
          message: trimmedMessage,
          createdAt: serverTimestamp(),
        });
      } else {
        const conversationReference = doc(
          db,
          "BanticoTeam",
          "customer_support",
          "conversations",
          conversation.id,
        );

        const messageReference = doc(
          collection(
            conversationReference,
            "messages",
          ),
        );

        batch.set(messageReference, {
          senderId: user.uid,
          senderType: "user",
          message: trimmedMessage,
          createdAt: serverTimestamp(),
        });

        batch.update(conversationReference, {
          lastMessage: trimmedMessage,
          status: "open",
          unreadByTeam: true,
          unreadByUser: false,
          currentPage: window.location.pathname,
          updatedAt: serverTimestamp(),
        });
      }

      await batch.commit();
      setMessage("");
    } catch (error) {
      console.error(
        "Could not send customer-support message:",
        error,
      );
    } finally {
      setIsSending(false);
    }
  }

  function openMessages() {
    setActiveTab("messages");
  }

  function toggleWidget() {
    if (isOpen) {
      setIsOpen(false);
      return;
    }

    setIsWidgetMounted(true);

    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        setIsOpen(true);
      });
    });
  }

  const normalizedHelpSearch = helpSearch
    .trim()
    .toLowerCase();

  const filteredArticles = HELP_ARTICLES.filter(
    (article) =>
      article
        .toLowerCase()
        .includes(normalizedHelpSearch),
  );

  if (isAuthLoading || !user) {
    return null;
  }

  return (
    <>
      <button
        type="button"
        onClick={toggleWidget}
        aria-label={
          isOpen
            ? "Close Bantico support"
            : "Open Bantico support"
        }
        className="fixed bottom-5 right-5 z-[100] grid h-[52px] w-[52px] place-items-center rounded-full bg-[#111111] text-white  transition hover:scale-[1.03] active:scale-[0.97]"
      >
        {isOpen ? <CloseIcon /> : <LauncherIcon />}

        {!isOpen && conversation?.unreadByUser ? (
          <span className="absolute right-0 top-0 h-3.5 w-3.5 rounded-full border-[3px] border-white bg-[#7A74FF]" />
        ) : null}
      </button>

      {isWidgetMounted ? (
        <section
          aria-label="Bantico customer support"
          onTransitionEnd={(event) => {
            if (
              event.target === event.currentTarget &&
              !isOpen
            ) {
              setIsWidgetMounted(false);
            }
          }}
          className={[
            "fixed bottom-[84px] right-5 z-[99] flex h-[min(650px,calc(100vh-110px))] w-[min(390px,calc(100vw-24px))] origin-bottom-right flex-col overflow-hidden rounded-[20px] border border-black/[0.08] bg-white shadow-[0_26px_80px_rgba(0,0,0,0.21)] will-change-transform transition-[opacity,transform] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
            isOpen
              ? "translate-y-0 scale-100 opacity-100"
              : "pointer-events-none translate-y-4 scale-[0.96] opacity-0",
          ].join(" ")}
        >
          <div className="min-h-0 flex-1 overflow-hidden">
            {activeTab === "home" ? (
              <div className="h-full overflow-y-auto bg-[#F7F7F9]">
                <div className="relative min-h-[310px] overflow-hidden bg-[linear-gradient(145deg,#696CDB_0%,#9299E3_48%,#EEF0FF_100%)] px-6 pb-16 pt-6">
                  <div className="absolute -right-20 top-28 h-56 w-56 rounded-full bg-white/20 blur-3xl" />

                  <div className="absolute -left-24 bottom-[-35px] h-52 w-52 rounded-full bg-[#7A74FF]/20 blur-3xl" />

                  <div className="relative flex items-start justify-between">
                    <div className="flex min-h-9 items-center">
                      <img
                        src="/Bantico_logo_Full_White.svg"
                        alt="Bantico"
                        className="h-8 w-auto max-w-[150px] object-contain"
                      />
                    </div>

                    <TeamAvatars />
                  </div>

                  <div className="relative mt-[82px]">
                    <p className="text-[20px] font-medium tracking-[-0.35px] text-white/65">
                      Hey there 👋
                    </p>

                    <h2 className="mt-0.5 text-[28px] font-semibold leading-[1.1] tracking-[-0.85px] text-white">
                      How can we help?
                    </h2>
                  </div>
                </div>

                <div className="relative -mt-[48px] px-5 pb-6">
                  <button
                    type="button"
                    onClick={openMessages}
                    className="flex w-full items-center justify-between rounded-[16px] border border-black/[0.05] bg-white px-5 py-4 text-left  transition hover:-translate-y-px "
                  >
                    <div className="min-w-0">
                      <p className="text-[14px] font-semibold text-[#17171C]">
                        Send us a message
                      </p>

                      <p className="mt-1 text-[12px] text-black/45">
                        Usual reply time is a few hours
                      </p>
                    </div>

                    <span className="ml-4 shrink-0 text-[#6D68EA]">
                      <ChevronRightIcon />
                    </span>
                  </button>

                  <div className="mt-4 overflow-hidden rounded-[16px] border border-black/[0.05] bg-white transition hover:-translate-y-px ">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab("help");
                      }}
                      className="m-3 flex w-[calc(100%-24px)] items-center justify-between rounded-[11px] bg-[#F5F5F7] px-4 py-3 text-left transition hover:bg-[#EFEFF3]"
                    >
                      <span className="text-[13px] font-semibold text-[#19191F]">
                        Search for help
                      </span>

                      <span className="text-[#6D68EA]">
                        <SearchIcon />
                      </span>
                    </button>

                    <div className="px-5 pb-3">
                      {HELP_ARTICLES.slice(0, 3).map(
                        (article) => (
                          <button
                            type="button"
                            key={article}
                            onClick={() => {
                              setHelpSearch(article);
                              setActiveTab("help");
                            }}
                            className="flex w-full items-center justify-between gap-3 border-t border-black/[0.05] py-3.5 text-left first:border-t-0"
                          >
                            <span className="text-[12px] leading-[18px] text-[#25252B]">
                              {article}
                            </span>

                            <span className="shrink-0 text-[#6D68EA]">
                              <ChevronRightIcon />
                            </span>
                          </button>
                        ),
                      )}
                    </div>
                  </div>
                </div>
              </div>
            ) : null}

            {activeTab === "messages" ? (
              <div className="flex h-full min-h-0 flex-col bg-white">
                <header className="flex h-[74px] shrink-0 items-center gap-3.5 border-b border-black/[0.07] bg-white px-5">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab("home");
                    }}
                    aria-label="Back to support home"
                    className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-[#222228] transition hover:bg-black/[0.05]"
                  >
                    <BackIcon />
                  </button>

                  <TeamAvatars compact />

                  <div className="min-w-0 flex-1">
                    <h2 className="truncate text-[14px] font-semibold leading-5 text-[#19191F]">
                      Bantico
                    </h2>

                    <div className="mt-0.5 flex items-center gap-1 text-[11px] text-black/45">
                      <ClockIcon />

                      <span>A few hours</span>
                    </div>
                  </div>
                </header>

                <div className="min-h-0 flex-1 overflow-y-auto bg-[#FCFCFC] px-5 py-5">
                  {messages.length === 0 ? (
                    <div className="flex h-full min-h-[280px] items-center justify-center px-6 text-center">
                      <div>
                        <div className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-[#F0EFFF] text-[#6D68EA]">
                          <MessagesIcon />
                        </div>

                        <p className="mt-3.5 text-[13px] font-medium text-[#292930]">
                          Start a conversation
                        </p>

                        <p className="mx-auto mt-1.5 max-w-[250px] text-[11px] leading-[17px] text-black/40">
                          Ask a question, report an issue, or
                          share feedback about Bantico.
                        </p>
                      </div>
                    </div>
                  ) : null}

                  {messages.map((supportMessage) => {
                    const isUserMessage =
                      supportMessage.senderType === "user";

                    return (
                      <div
                        key={supportMessage.id}
                        className={[
                          "mb-3 flex",
                          isUserMessage
                            ? "justify-end"
                            : "justify-start",
                        ].join(" ")}
                      >
                        <div
                          className={[
                            "max-w-[82%] rounded-[15px] px-3.5 py-2.5",
                            isUserMessage
                              ? "rounded-br-[4px] bg-[#6C67D9] text-white"
                              : "rounded-bl-[4px] border border-black/[0.07] bg-white text-[#303038] shadow-[0_1px_3px_rgba(0,0,0,0.04)]",
                          ].join(" ")}
                        >
                          <p className="whitespace-pre-wrap break-words text-[12px] leading-[18px]">
                            {supportMessage.message}
                          </p>

                          <p
                            className={[
                              "mt-1 text-right text-[9px]",
                              isUserMessage
                                ? "text-white/55"
                                : "text-black/30",
                            ].join(" ")}
                          >
                            {formatMessageTime(
                              supportMessage.createdAt,
                            )}
                          </p>
                        </div>
                      </div>
                    );
                  })}

                  <div ref={messagesEndRef} />
                </div>

                <div className="shrink-0 bg-white px-5 pb-5 pt-2.5">
                  <form onSubmit={handleSubmit}>
                    <div className="flex min-h-[52px] items-end gap-2 rounded-full border border-black/[0.09] bg-white p-[5px] pl-[18px]  transition focus-within:border-[#706BDB] focus-within:ring-2 focus-within:ring-[#706BDB]/10">
                      <textarea
                        value={message}
                        onChange={(event) => {
                          setMessage(event.target.value);
                        }}
                        onKeyDown={(event) => {
                          if (
                            event.key === "Enter" &&
                            !event.shiftKey
                          ) {
                            event.preventDefault();
                            event.currentTarget.form?.requestSubmit();
                          }
                        }}
                        rows={1}
                        maxLength={3000}
                        placeholder="Message..."
                        className="max-h-28 min-h-[40px] min-w-0 flex-1 resize-none bg-transparent py-[10px] text-[12px] leading-[18px] text-[#252525] outline-none placeholder:text-black/40"
                      />

                      <button
                        type="submit"
                        disabled={
                          !message.trim() || isSending
                        }
                        aria-label="Send support message"
                        className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#6964D7] text-white transition hover:bg-[#5C57C9] disabled:cursor-not-allowed disabled:bg-black/10 disabled:text-black/25"
                      >
                        <ArrowUpIcon />
                      </button>
                    </div>
                  </form>

                  {showPrivacyNotice ? (
                    <div className="relative mt-3.5 rounded-[13px] bg-[#F7F7F7] px-4 py-3.5 pr-10">
                      <p className="text-[10px] leading-[15px] text-black/45">
                        By chatting with us, you agree that this
                        conversation may be stored so Bantico can
                        provide support, as described in our{" "}
                        <a
                          href="/privacy"
                          className="underline underline-offset-2 hover:text-black/70"
                        >
                          Privacy Policy
                        </a>
                        .
                      </p>

                      <button
                        type="button"
                        onClick={() => {
                          setShowPrivacyNotice(false);
                        }}
                        aria-label="Dismiss privacy notice"
                        className="absolute right-2.5 top-2.5 grid h-6 w-6 place-items-center rounded-full text-black/45 transition hover:bg-black/[0.05] hover:text-black/70"
                      >
                        <CloseIcon />
                      </button>
                    </div>
                  ) : null}
                </div>
              </div>
            ) : null}

            {activeTab === "help" ? (
              <div className="flex h-full min-h-0 flex-col bg-[#F7F7F9]">
                <header className="shrink-0 bg-[linear-gradient(135deg,#6769DA,#A0A5E8)] px-5 pb-5 pt-4 text-white">
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab("home");
                      }}
                      aria-label="Back to support home"
                      className="grid h-9 w-9 place-items-center rounded-full bg-white/15 transition hover:bg-white/25"
                    >
                      <BackIcon />
                    </button>

                    <h2 className="text-[15px] font-semibold">
                      Help center
                    </h2>
                  </div>

                  <div className="mt-4 flex items-center gap-2.5 rounded-[12px] bg-white px-4 py-3 text-[#25252B] ">
                    <SearchIcon />

                    <input
                      value={helpSearch}
                      onChange={(event) => {
                        setHelpSearch(event.target.value);
                      }}
                      autoFocus
                      placeholder="Search Bantico help"
                      className="min-w-0 flex-1 bg-transparent text-[12px] outline-none placeholder:text-black/35"
                    />
                  </div>
                </header>

                <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
                  <div className="overflow-hidden rounded-[15px] border border-black/[0.06] bg-white s">
                    {filteredArticles.length > 0 ? (
                      filteredArticles.map((article) => (
                        <button
                          key={article}
                          type="button"
                          className="flex w-full items-center justify-between gap-3 border-b border-black/[0.06] px-4 py-4 text-left last:border-b-0"
                        >
                          <span className="text-[12px] leading-[18px] text-[#292930]">
                            {article}
                          </span>

                          <span className="shrink-0 text-[#6D68EA]">
                            <ChevronRightIcon />
                          </span>
                        </button>
                      ))
                    ) : (
                      <div className="px-6 py-12 text-center">
                        <p className="text-[13px] font-medium text-[#292930]">
                          No articles found
                        </p>

                        <button
                          type="button"
                          onClick={openMessages}
                          className="mt-3 text-[12px] font-medium text-[#6D68EA]"
                        >
                          Message Bantico Support
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ) : null}

            {activeTab === "tickets" ||
            activeTab === "tasks" ? (
              <div className="flex h-full flex-col bg-[#F7F7F9]">
                <header className="shrink-0 bg-[linear-gradient(135deg,#6769DA,#A0A5E8)] px-5 pb-5 pt-5 text-white">
                  <h2 className="text-[15px] font-semibold capitalize">
                    {activeTab}
                  </h2>
                </header>

                <div className="grid flex-1 place-items-center px-8 text-center">
                  <div>
                    <div className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-[#ECEBFF] text-[#6D68EA]">
                      {activeTab === "tickets" ? (
                        <TicketIcon />
                      ) : (
                        <TasksIcon />
                      )}
                    </div>

                    <p className="mt-3.5 text-[13px] font-semibold text-[#292930]">
                      Coming soon
                    </p>

                    <p className="mt-1.5 text-[11px] leading-[17px] text-black/40">
                      This support feature will be available in a
                      future Bantico update.
                    </p>
                  </div>
                </div>
              </div>
            ) : null}
          </div>

          {activeTab !== "messages" ? (
            <nav className="flex h-[66px] shrink-0 items-stretch border-t border-black/[0.07] bg-white px-1">
              <NavigationButton
                label="Home"
                tab="home"
                activeTab={activeTab}
                onClick={() => {
                  setActiveTab("home");
                }}
              >
                <HomeIcon />
              </NavigationButton>

              <NavigationButton
                label="Messages"
                tab="messages"
                activeTab={activeTab}
                onClick={openMessages}
                hasNotification={conversation?.unreadByUser}
              >
                <MessagesIcon />
              </NavigationButton>

              <NavigationButton
                label="Tickets"
                tab="tickets"
                activeTab={activeTab}
                onClick={() => {
                  setActiveTab("tickets");
                }}
              >
                <TicketIcon />
              </NavigationButton>

              <NavigationButton
                label="Help"
                tab="help"
                activeTab={activeTab}
                onClick={() => {
                  setActiveTab("help");
                }}
              >
                <HelpIcon />
              </NavigationButton>

            </nav>
          ) : null}
        </section>
      ) : null}
    </>
  );
}