"use client";

import {
  type ChangeEvent,
  type FormEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  collection,
  doc,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  type Timestamp,
  updateDoc,
} from "firebase/firestore";
import {
  onAuthStateChanged,
  type User,
} from "firebase/auth";
import {
  deleteObject,
  getDownloadURL,
  getStorage,
  ref as storageRef,
  uploadBytes,
} from "firebase/storage";
import { Message } from "reicon-react";

import { auth, db } from "@/lib/firebaseClient";

const MAX_ATTACHMENTS = 5;
const MAX_ATTACHMENT_SIZE = 10 * 1024 * 1024; // 10 MB

const ALLOWED_ATTACHMENT_TYPES = new Set([
  "application/pdf",
  "text/plain",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
]);

type SupportAttachment = {
  name: string;
  url: string;
  storagePath: string;
  contentType: string;
  size: number;
};

type PendingAttachment = {
  id: string;
  file: File;
  previewUrl?: string;
};

type SupportMessage = {
  id: string;
  senderId: string;
  senderType: "user" | "support";
  message: string;
  attachments?: SupportAttachment[];
  sortOrder?: number;
  systemGenerated?: boolean;
  createdAt?: Timestamp | null;
};

type SupportConversation = {
  id: string;
  userId: string;
  status: "open" | "waiting_for_customer" | "resolved";
  unreadByTeam?: boolean;
  unreadByUser?: boolean;
  lastMessage?: string;
  messageCount?: number;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
};

type SupportAvailability = {
  isOpen: boolean;
  label: string;
};

function formatMessageTime(timestamp?: Timestamp | null) {
  if (!timestamp) return "";

  return new Intl.DateTimeFormat(undefined, {
    hour: "2-digit",
    minute: "2-digit",
  }).format(timestamp.toDate());
}

function formatFileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getSupportFirstName(user: User) {
  const displayName = user.displayName?.trim();

  if (displayName) {
    const firstName = displayName.split(/\s+/)[0]?.trim();
    if (firstName) return firstName;
  }

  const emailLocalPart = user.email?.split("@")[0]?.trim() || "";

  if (emailLocalPart) {
    // Prefer the first separated token when the address uses dots,
    // underscores, or hyphens.
    const separatedToken = emailLocalPart
      .split(/[._-]+/)
      .find((part) => /^[a-zA-Z]+$/.test(part) && part.length > 1);

    if (separatedToken) {
      return (
        separatedToken.charAt(0).toUpperCase() +
        separatedToken.slice(1).toLowerCase()
      );
    }

    // Handles addresses such as "elisabeth97bangoura" by taking the
    // leading alphabetic first-name portion before the first number.
    const leadingName = emailLocalPart.match(/^[a-zA-Z]+/)?.[0];

    if (leadingName) {
      return (
        leadingName.charAt(0).toUpperCase() +
        leadingName.slice(1).toLowerCase()
      );
    }
  }

  return "there";
}

function sanitizeFileName(name: string) {
  return name
    .normalize("NFKD")
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "") || "attachment";
}

function isAllowedAttachment(file: File) {
  return file.type.startsWith("image/") || ALLOWED_ATTACHMENT_TYPES.has(file.type);
}

function LauncherIcon() {
  return <Message size={24} weight="Filled" />;
}

function CloseIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className="h-[18px] w-[18px]">
      <path d="m7 7 10 10M17 7 7 17" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function ArrowUpIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className="h-[19px] w-[19px]">
      <path d="M12 18V6M7.5 10.5 12 6l4.5 4.5" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function ClockIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className="h-[14px] w-[14px]">
      <circle cx="12" cy="12" r="8" stroke="currentColor" strokeWidth="1.7" />
      <path d="M12 7.5V12l3 2" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function PaperclipIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className="h-[18px] w-[18px]">
      <path d="m8.5 12.5 6.2-6.2a3.25 3.25 0 1 1 4.6 4.6l-8.35 8.35a5 5 0 0 1-7.07-7.07l8.1-8.1" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function FileIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className="h-[16px] w-[16px]">
      <path d="M7 3h6l4 4v14H7V3Z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
      <path d="M13 3v5h5" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
    </svg>
  );
}

function getCustomerSupportAvailability(): SupportAvailability {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Berlin",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date());

  const berlinHour = Number(parts.find((part) => part.type === "hour")?.value ?? "0");
  const berlinMinute = Number(parts.find((part) => part.type === "minute")?.value ?? "0");

  const minutesNow = berlinHour * 60 + berlinMinute;
  const opensAt = 8 * 60;
  const closesAt = 22 * 60;
  const isOpen = minutesNow >= opensAt && minutesNow < closesAt;

  if (isOpen) return { isOpen: true, label: "Open now · until 22:00" };
  if (minutesNow < opensAt) return { isOpen: false, label: "Closed · opens at 08:00" };
  return { isOpen: false, label: "Closed · opens tomorrow at 08:00" };
}

function TeamAvatars({ isSupportActive }: { isSupportActive: boolean }) {
  return (
    <div className="flex shrink-0 items-center">
      <div className="relative z-30 shrink-0">
        <div className="h-[31px] w-[31px] overflow-hidden rounded-full border-2 border-white bg-[#F0EFFF]">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/IMG_2451%202.png" alt="Bantico Support" className="h-full w-full object-cover object-center" />
        </div>
        <span
          aria-label={isSupportActive ? "Customer support is active" : "Customer support is inactive"}
          title={isSupportActive ? "Customer support is active" : "Customer support is inactive"}
          className={[
            "absolute bottom-0 right-0 z-40 h-[10px] w-[10px] rounded-full border-2 border-white",
            isSupportActive ? "bg-[#22C55E]" : "bg-[#A3A3A3]",
          ].join(" ")}
        />
      </div>
      <div className="relative z-20 -ml-2 grid h-[31px] w-[31px] place-items-center rounded-full border-2 border-white bg-[#181925] text-[10px] font-semibold text-white">B</div>
      <div className="relative z-10 -ml-2 grid h-[31px] w-[31px] place-items-center rounded-full border-2 border-white bg-[#DDD9FF] text-[9px] font-semibold text-[#625CE7]">AI</div>
    </div>
  );
}

function MessageAttachments({ attachments, isUserMessage }: { attachments: SupportAttachment[]; isUserMessage: boolean }) {
  if (attachments.length === 0) return null;

  return (
    <div className={attachments.length > 0 ? "mb-2 space-y-2" : ""}>
      {attachments.map((attachment) => {
        const isImage = attachment.contentType.startsWith("image/");

        if (isImage) {
          return (
            <a
              key={attachment.storagePath}
              href={attachment.url}
              target="_blank"
              rel="noreferrer"
              className="block overflow-hidden rounded-[10px] bg-black/[0.04]"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={attachment.url} alt={attachment.name} className="max-h-[220px] w-full object-cover" />
            </a>
          );
        }

        return (
          <a
            key={attachment.storagePath}
            href={attachment.url}
            target="_blank"
            rel="noreferrer"
            className={[
              "flex min-w-0 items-center gap-2.5 rounded-[10px] border px-3 py-2.5",
              isUserMessage
                ? "border-white/20 bg-white/10 text-white"
                : "border-black/[0.07] bg-[#F8F8FA] text-[#303038]",
            ].join(" ")}
          >
            <span className={isUserMessage ? "text-white/80" : "text-black/55"}><FileIcon /></span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[11px] font-medium">{attachment.name}</span>
              <span className={isUserMessage ? "block text-[9px] text-white/55" : "block text-[9px] text-black/35"}>{formatFileSize(attachment.size)}</span>
            </span>
          </a>
        );
      })}
    </div>
  );
}

type CustomerSupportWidgetProps = {
  open?: boolean;
  onOpenChange?: (
    open: boolean,
  ) => void;
  hideLauncher?: boolean;
};

export default function CustomerSupportWidget({
  open,
  onOpenChange,
  hideLauncher = false,
}: CustomerSupportWidgetProps = {}) {
  const [user, setUser] = useState<User | null>(null);
  const [isAuthLoading, setIsAuthLoading] = useState(true);
  const [
    internalOpen,
    setInternalOpen,
  ] = useState(false);
  const [isWidgetMounted, setIsWidgetMounted] = useState(false);

  const isControlled =
    typeof open === "boolean";

  const isOpen =
    isControlled
      ? Boolean(open)
      : internalOpen;
  const [conversation, setConversation] = useState<SupportConversation | null>(null);
  const [messages, setMessages] = useState<SupportMessage[]>([]);
  const [message, setMessage] = useState("");
  const [pendingAttachments, setPendingAttachments] = useState<PendingAttachment[]>([]);
  const [isSending, setIsSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [supportAvailability, setSupportAvailability] = useState<SupportAvailability>({
    isOpen: false,
    label: "Support hours · 08:00–22:00 Berlin time",
  });

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (isOpen) {
      setIsWidgetMounted(true);
    }
  }, [isOpen]);

  useEffect(() => {
    const updateSupportAvailability = () => setSupportAvailability(getCustomerSupportAvailability());
    updateSupportAvailability();
    const intervalId = window.setInterval(updateSupportAvailability, 60_000);
    return () => window.clearInterval(intervalId);
  }, []);

  useEffect(() => onAuthStateChanged(auth, (currentUser) => {
    setUser(currentUser);
    setIsAuthLoading(false);
  }), []);

  useEffect(() => {
    return () => {
      pendingAttachments.forEach((attachment) => {
        if (attachment.previewUrl) URL.revokeObjectURL(attachment.previewUrl);
      });
    };
  }, [pendingAttachments]);

  useEffect(() => {
    if (!user) {
      setConversation(null);
      return;
    }

    const conversationReference = doc(db, "BanticoTeam", "CustomerSupport", "users", user.uid);

    return onSnapshot(
      conversationReference,
      (snapshot) => {
        if (!snapshot.exists()) {
          setConversation(null);
          return;
        }
        setConversation({ id: snapshot.id, ...snapshot.data() } as SupportConversation);
      },
      (error) => console.error("Could not load customer-support conversation:", error),
    );
  }, [user]);

  useEffect(() => {
    if (!user) {
      setMessages([]);
      return;
    }

    const messagesReference = collection(db, "BanticoTeam", "CustomerSupport", "users", user.uid, "messages");

    return onSnapshot(
      messagesReference,
      (snapshot) => {
        const nextMessages = snapshot.docs
          .map((messageDocument) => ({ id: messageDocument.id, ...messageDocument.data() }) as SupportMessage)
          .sort((first, second) => {
            const firstSortOrder = Number(first.sortOrder ?? 0);
            const secondSortOrder = Number(second.sortOrder ?? 0);
            if (firstSortOrder > 0 && secondSortOrder > 0 && firstSortOrder !== secondSortOrder) {
              return firstSortOrder - secondSortOrder;
            }
            const firstTime = first.createdAt?.toMillis?.() ?? 0;
            const secondTime = second.createdAt?.toMillis?.() ?? 0;
            if (firstTime !== secondTime) return firstTime - secondTime;
            return first.id.localeCompare(second.id);
          });

        setMessages(nextMessages);
        setSendError(null);
      },
      (error) => {
        console.error("Could not load customer-support messages:", error);
        setSendError("Messages were saved, but the conversation could not be loaded.");
      },
    );
  }, [user]);

  useEffect(() => {
    if (!isOpen || !conversation?.id || !conversation.unreadByUser) return;

    const conversationReference = doc(db, "BanticoTeam", "CustomerSupport", "users", conversation.id);
    void updateDoc(conversationReference, { unreadByUser: false }).catch((error) => {
      console.error("Could not mark support conversation as read:", error);
    });
  }, [conversation?.id, conversation?.unreadByUser, isOpen]);

  useEffect(() => {
    if (!isOpen) return;

    const handleEscape = (
      event: KeyboardEvent,
    ) => {
      if (event.key === "Escape") {
        setWidgetOpen(false);
      }
    };

    window.addEventListener(
      "keydown",
      handleEscape,
    );

    const frame = window.requestAnimationFrame(() => {
      messagesEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
    });

    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener(
        "keydown",
        handleEscape,
      );
    };
  }, [isOpen, messages, pendingAttachments]);

  function handleFileSelection(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (files.length === 0) return;

    setSendError(null);

    setPendingAttachments((current) => {
      const availableSlots = MAX_ATTACHMENTS - current.length;
      if (availableSlots <= 0) {
        setSendError(`You can attach up to ${MAX_ATTACHMENTS} files.`);
        return current;
      }

      const accepted: PendingAttachment[] = [];
      let rejectionMessage = "";

      for (const file of files.slice(0, availableSlots)) {
        if (!isAllowedAttachment(file)) {
          rejectionMessage = "Please upload an image, PDF, Word document, or text file.";
          continue;
        }
        if (file.size > MAX_ATTACHMENT_SIZE) {
          rejectionMessage = `${file.name} is larger than 10 MB.`;
          continue;
        }

        accepted.push({
          id: `${Date.now()}-${crypto.randomUUID()}`,
          file,
          previewUrl: file.type.startsWith("image/") ? URL.createObjectURL(file) : undefined,
        });
      }

      if (files.length > availableSlots) {
        rejectionMessage = `You can attach up to ${MAX_ATTACHMENTS} files.`;
      }
      if (rejectionMessage) setSendError(rejectionMessage);

      return [...current, ...accepted];
    });
  }

  function removePendingAttachment(id: string) {
    setPendingAttachments((current) => {
      const target = current.find((attachment) => attachment.id === id);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return current.filter((attachment) => attachment.id !== id);
    });
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const trimmedMessage = message.trim();
    if (!user || isSending || (!trimmedMessage && pendingAttachments.length === 0)) return;

    setIsSending(true);
    setSendError(null);

    const conversationReference = doc(db, "BanticoTeam", "CustomerSupport", "users", user.uid);
    const messageReference = doc(collection(conversationReference, "messages"));
    const storage = getStorage(auth.app);
    const uploadedAttachments: SupportAttachment[] = [];

    try {
      for (const pending of pendingAttachments) {
        const safeName = sanitizeFileName(pending.file.name);
        const path = `BanticoTeam/CustomerSupport/users/${user.uid}/attachments/${messageReference.id}/${crypto.randomUUID()}-${safeName}`;
        const attachmentReference = storageRef(storage, path);

        await uploadBytes(attachmentReference, pending.file, {
          contentType: pending.file.type || "application/octet-stream",
          customMetadata: {
            userId: user.uid,
            messageId: messageReference.id,
          },
        });

        uploadedAttachments.push({
          name: pending.file.name,
          url: await getDownloadURL(attachmentReference),
          storagePath: path,
          contentType: pending.file.type || "application/octet-stream",
          size: pending.file.size,
        });
      }

      await runTransaction(db, async (transaction) => {
        const conversationSnapshot = await transaction.get(conversationReference);
        const userName = user.displayName?.trim() || user.email?.split("@")[0] || "Bantico user";
        const conversationData = conversationSnapshot.data();
        const previousMessageCount = Number(conversationData?.messageCount ?? 0);
        const lastMessage = trimmedMessage || (uploadedAttachments.length === 1 ? `Sent ${uploadedAttachments[0].name}` : `Sent ${uploadedAttachments.length} attachments`);

        if (!conversationSnapshot.exists()) {
          transaction.set(conversationReference, {
            userId: user.uid,
            workspaceId: null,
            userName,
            userEmail: user.email ?? "",
            userPhotoURL: user.photoURL ?? "",
            subject: "Bantico support conversation",
            category: "other",
            status: "open",
            lastMessage,
            lastSenderType: "user",
            messageCount: 1,
            unreadByTeam: true,
            unreadByUser: false,
            currentPage: window.location.pathname,
            browser: window.navigator.userAgent,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else {
          transaction.update(conversationReference, {
            userName,
            userEmail: user.email ?? "",
            userPhotoURL: user.photoURL ?? "",
            lastMessage,
            lastSenderType: "user",
            messageCount: previousMessageCount + 1,
            status: "open",
            unreadByTeam: true,
            unreadByUser: false,
            currentPage: window.location.pathname,
            browser: window.navigator.userAgent,
            updatedAt: serverTimestamp(),
          });
        }

        transaction.set(messageReference, {
          senderId: user.uid,
          senderType: "user",
          message: trimmedMessage,
          attachments: uploadedAttachments,
          sortOrder: previousMessageCount + 1,
          readByTeam: false,
          createdAt: serverTimestamp(),
        });
      });

      setMessages((currentMessages) => {
        if (currentMessages.some((currentMessage) => currentMessage.id === messageReference.id)) return currentMessages;

        return [
          ...currentMessages,
          {
            id: messageReference.id,
            senderId: user.uid,
            senderType: "user",
            message: trimmedMessage,
            attachments: uploadedAttachments,
            sortOrder: currentMessages.length + 1,
            createdAt: null,
          },
        ];
      });

      pendingAttachments.forEach((attachment) => {
        if (attachment.previewUrl) URL.revokeObjectURL(attachment.previewUrl);
      });
      setPendingAttachments([]);
      setMessage("");
    } catch (error) {
      console.error("Could not send customer-support message:", error);

      // Avoid leaving orphaned uploads if the Firestore message write fails.
      await Promise.allSettled(
        uploadedAttachments.map((attachment) =>
          deleteObject(storageRef(storage, attachment.storagePath)),
        ),
      );

      const errorCode =
        typeof error === "object" &&
        error !== null &&
        "code" in error
          ? String((error as { code?: unknown }).code ?? "")
          : "";

      if (errorCode === "storage/unauthorized") {
        setSendError(
          "Upload blocked by Firebase Storage rules. Publish the CustomerSupport Storage rule, then try again.",
        );
      } else if (errorCode === "storage/bucket-not-found") {
        setSendError(
          "Firebase Storage is not configured for this project. Check storageBucket in firebaseClient.",
        );
      } else if (errorCode.startsWith("storage/")) {
        setSendError(`Attachment upload failed (${errorCode}).`);
      } else if (errorCode === "permission-denied" || errorCode === "firestore/permission-denied") {
        setSendError(
          "Message upload succeeded, but Firestore blocked the message write. Publish the updated Firestore support rules.",
        );
      } else {
        setSendError(
          error instanceof Error && error.message
            ? error.message
            : "Message or attachment could not be sent. Please try again.",
        );
      }
    } finally {
      setIsSending(false);
    }
  }

  function setWidgetOpen(
    nextOpen: boolean,
  ) {
    if (!isControlled) {
      setInternalOpen(nextOpen);
    }

    onOpenChange?.(nextOpen);
  }

  function toggleWidget() {
    if (isOpen) {
      setWidgetOpen(false);
      return;
    }

    setIsWidgetMounted(true);
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() =>
        setWidgetOpen(true),
      );
    });
  }

  if (isAuthLoading || !user) return null;

  const supportName = getSupportFirstName(user);

  return (
    <>
      {!hideLauncher ? (
        <button
          type="button"
          onClick={toggleWidget}
          aria-label={isOpen ? "Close Bantico support" : "Open Bantico support"}
          className="fixed bottom-5 right-5 z-[100] grid h-[52px] w-[52px] place-items-center rounded-full bg-[#111111] text-white transition hover:scale-[1.03] active:scale-[0.97]"
        >
          {isOpen ? <CloseIcon /> : <LauncherIcon />}
          {!isOpen && conversation?.unreadByUser ? <span className="absolute right-0 top-0 h-3.5 w-3.5 rounded-full border-[3px] border-white bg-[#7A74FF]" /> : null}
        </button>
      ) : null}

      {isWidgetMounted ? (
        <section
          aria-label="Bantico customer support"
          onTransitionEnd={(event) => {
            if (event.target === event.currentTarget && !isOpen) setIsWidgetMounted(false);
          }}
          className={[
            "fixed bottom-[15px] right-5 z-[99] flex h-[min(650px,calc(100vh-110px))] w-[min(390px,calc(100vw-24px))] origin-bottom-right flex-col overflow-hidden rounded-[20px] border border-black/[0.08] bg-white shadow-[0_26px_80px_rgba(0,0,0,0.21)] will-change-transform transition-[opacity,transform] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
            isOpen ? "translate-y-0 scale-100 opacity-100" : "pointer-events-none translate-y-4 scale-[0.96] opacity-0",
          ].join(" ")}
        >
          <div className="flex h-full min-h-0 flex-col bg-white">
            <header className="flex h-[74px] shrink-0 items-center gap-3.5 border-b border-black/[0.07] bg-white px-5">
              <TeamAvatars isSupportActive={supportAvailability.isOpen} />
              <div className="min-w-0 flex-1">
                <h2 className="truncate text-[14px] font-semibold leading-5 text-[#19191F]">Bantico Support</h2>
                <div className="mt-0.5 flex items-center gap-1 text-[11px] text-black/45">
                  <ClockIcon />
                  <span>{supportAvailability.label}</span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setWidgetOpen(false)}
                aria-label="Close support"
                title="Close support"
                className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-black/45 transition hover:bg-black/[0.045] hover:text-black/70"
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  aria-hidden="true"
                  className="h-[17px] w-[17px]"
                >
                  <path
                    d="m7 9.5 5 5 5-5"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
            </header>

            <div className="min-h-0 flex-1 overflow-y-auto bg-[#FCFCFC] px-5 py-5">
              {messages.length === 0 ? (
                <div className="flex min-h-full items-end pb-2">
                  <div className="flex justify-start">
                    <div className="w-[270px] max-w-[92%] rounded-[18px] rounded-bl-[5px] border border-black/[0.07] bg-white px-4 py-3 ">
                      <p className="text-[12px] font-medium leading-[18px] text-[#292930]">Hey {supportName} 👋</p>
                      <p className="mt-1 text-[12px] leading-[18px] text-black/50">What can we help you with?</p>
                    </div>
                  </div>
                </div>
              ) : null}

              {messages.map((supportMessage) => {
                const isUserMessage = supportMessage.senderType === "user";
                const attachments = supportMessage.attachments ?? [];

                return (
                  <div key={supportMessage.id} className={["mb-3 flex", isUserMessage ? "justify-end" : "justify-start"].join(" ")}>
                    <div
                      className={[
                        "max-w-[82%] rounded-[15px] px-3.5 py-2.5",
                        isUserMessage
                          ? "rounded-br-[4px] bg-[#6C67D9] text-white"
                          : "rounded-bl-[4px] border border-black/[0.07] bg-white text-[#303038]",
                      ].join(" ")}
                    >
                      <MessageAttachments attachments={attachments} isUserMessage={isUserMessage} />

                      {supportMessage.message ? (
                        <p className="whitespace-pre-wrap break-words text-[12px] leading-[18px]">{supportMessage.message}</p>
                      ) : null}

                      <p className={["mt-1 text-right text-[9px]", isUserMessage ? "text-white/55" : "text-black/30"].join(" ")}>
                        {formatMessageTime(supportMessage.createdAt)}
                      </p>
                    </div>
                  </div>
                );
              })}

              <div ref={messagesEndRef} />
            </div>

            <div className="shrink-0 border-t border-black/[0.05] bg-white px-5 pb-5 pt-3">
              {pendingAttachments.length > 0 ? (
                <div className="mb-2.5 flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                  {pendingAttachments.map((attachment) => (
                    <div key={attachment.id} className="relative shrink-0">
                      {attachment.previewUrl ? (
                        <div className="h-[58px] w-[58px] overflow-hidden rounded-[10px] border border-black/[0.08] bg-[#F5F5F7]">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={attachment.previewUrl} alt={attachment.file.name} className="h-full w-full object-cover" />
                        </div>
                      ) : (
                        <div className="flex h-[58px] max-w-[150px] items-center gap-2 rounded-[10px] border border-black/[0.08] bg-[#F7F7F9] px-3">
                          <span className="shrink-0 text-black/50"><FileIcon /></span>
                          <span className="min-w-0">
                            <span className="block truncate text-[10px] font-medium text-[#292930]">{attachment.file.name}</span>
                            <span className="block text-[8.5px] text-black/35">{formatFileSize(attachment.file.size)}</span>
                          </span>
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={() => removePendingAttachment(attachment.id)}
                        aria-label={`Remove ${attachment.file.name}`}
                        className="absolute -right-1.5 -top-1.5 grid h-5 w-5 place-items-center rounded-full border border-black/[0.08] bg-white text-black/55 shadow-sm hover:bg-[#F5F5F5]"
                      >
                        <svg viewBox="0 0 20 20" fill="none" className="h-2.5 w-2.5" aria-hidden="true">
                          <path d="m6 6 8 8M14 6l-8 8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                        </svg>
                      </button>
                    </div>
                  ))}
                </div>
              ) : null}

              <form onSubmit={handleSubmit}>
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept="image/*,.pdf,.doc,.docx,.txt"
                  onChange={handleFileSelection}
                  className="hidden"
                />

                <div className="flex min-h-[52px] items-end gap-1 rounded-full border border-black/[0.09] bg-white p-[5px] pl-[7px] transition focus-within:border-[#706BDB] focus-within:ring-2 focus-within:ring-[#706BDB]/10">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={isSending || pendingAttachments.length >= MAX_ATTACHMENTS}
                    aria-label="Attach image or document"
                    title="Attach image or document"
                    className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-black/45 transition hover:bg-black/[0.045] hover:text-black/70 disabled:cursor-not-allowed disabled:opacity-30"
                  >
                    <PaperclipIcon />
                  </button>

                  <textarea
                    value={message}
                    onChange={(event) => setMessage(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && !event.shiftKey) {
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
                    disabled={(!message.trim() && pendingAttachments.length === 0) || isSending}
                    aria-label="Send support message"
                    className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#6964D7] text-white transition hover:bg-[#5C57C9] disabled:cursor-not-allowed disabled:bg-black/10 disabled:text-black/25"
                  >
                    <ArrowUpIcon />
                  </button>
                </div>
              </form>

              {sendError ? <p className="mt-2 px-2 text-[10px] leading-[15px] text-red-600">{sendError}</p> : null}
            </div>
          </div>
        </section>
      ) : null}
    </>
  );
}