// app/(platform)/components/RoadmapPanel.tsx
"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ChevronDown,
  ChevronLeft,
  ContactRound,
  ListTodo,
  Map as MapIcon,
  MessagesSquare,
  Plus,
  Search,

  Paperclip,
  ThumbsUp,
  ChevronUp,
  ChevronDown as VoteChevronDown,
  X,
} from "lucide-react";
import { LinkSquare, Send12 } from "reicon-react";
import Avatar from "boring-avatars";
import { onAuthStateChanged } from "firebase/auth";
import {
  addDoc,
  arrayUnion,
  collection,
  doc,
  getDocsFromServer,
  increment,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  updateDoc,
  type DocumentData,
} from "firebase/firestore";
import { auth, db } from "@/lib/firebaseClient";

type RoadmapStatus = "Considering" | "Planned" | "In development" | "Released";

type RoadmapCategory =
  | "Feature"
  | "Improvement"
  | "Integration"
  | "Bug"
  | "UI / UX"
  | "Automation"
  | "Other";

type RoadmapComment = {
  id: string;
  author: string;
  authorId?: string;
  body: string;
  date: string;
  createdAtMs?: number;
};

type RoadmapIdea = {
  id: string;
  title: string;
  description: string;
  votes: number;
  comments: number;
  status: RoadmapStatus;
  category: RoadmapCategory;
  author: string;
  authorId?: string;
  date: string;
  commentItems: RoadmapComment[];
  voteDirection?: "up" | "down" | null;
  createdAtMs?: number;
  upvoterIds?: string[];
  downvoterIds?: string[];
};

const ROADMAP_IDEAS_PATH = ["ReadMap", "Ideas", "Ideas"] as const;

function roadmapIdeasCollection() {
  return collection(db, ...ROADMAP_IDEAS_PATH);
}

function publicDisplayName(_name?: string): string {
  // Roadmap authors are intentionally anonymous.
  // Never expose a person's real name, email, username, or initials.
  return "Anonymous";
}

function timestampToMillis(value: unknown): number {
  if (!value || typeof value !== "object") return 0;

  const maybeTimestamp = value as {
    toMillis?: () => number;
    seconds?: number;
  };

  if (typeof maybeTimestamp.toMillis === "function") {
    return maybeTimestamp.toMillis();
  }

  if (typeof maybeTimestamp.seconds === "number") {
    return maybeTimestamp.seconds * 1000;
  }

  return 0;
}

function formatRoadmapDate(createdAtMs: number): string {
  if (!createdAtMs) return "Just now";

  const diff = Math.max(0, Date.now() - createdAtMs);
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  const week = 7 * day;

  if (diff < minute) return "Just now";
  if (diff < hour) return `${Math.floor(diff / minute)}m ago`;
  if (diff < day) return `${Math.floor(diff / hour)}h ago`;
  if (diff < week) return `${Math.floor(diff / day)}d ago`;

  return new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
    year:
      new Date(createdAtMs).getFullYear() !== new Date().getFullYear()
        ? "numeric"
        : undefined,
  }).format(new Date(createdAtMs));
}

function normalizeStatus(value: unknown): RoadmapStatus {
  if (
    value === "Considering" ||
    value === "Planned" ||
    value === "In development" ||
    value === "Released"
  ) {
    return value;
  }

  return "Considering";
}

function normalizeCategory(value: unknown): RoadmapCategory {
  if (
    value === "Feature" ||
    value === "Improvement" ||
    value === "Integration" ||
    value === "Bug" ||
    value === "UI / UX" ||
    value === "Automation" ||
    value === "Other"
  ) {
    return value;
  }

  // Keep older roadmap ideas looking the same if they were saved
  // before categories existed.
  return "Improvement";
}

function normalizeComment(value: unknown): RoadmapComment | null {
  if (!value || typeof value !== "object") return null;

  const raw = value as Record<string, unknown>;
  const body = typeof raw.body === "string" ? raw.body : "";
  if (!body.trim()) return null;

  const createdAtMs =
    typeof raw.createdAtMs === "number" ? raw.createdAtMs : 0;

  return {
    id:
      typeof raw.id === "string" && raw.id
        ? raw.id
        : `comment-${createdAtMs || Date.now()}`,
    author: "Anonymous",
    authorId:
      typeof raw.authorId === "string" ? raw.authorId : undefined,
    body,
    date: formatRoadmapDate(createdAtMs),
    createdAtMs,
  };
}

function roadmapIdeaFromSnapshot(
  ideaSnapshot: {
    id: string;
    data: () => DocumentData;
  },
  currentUserId: string | null,
): RoadmapIdea {
  const data = ideaSnapshot.data();
  const createdAtMs = timestampToMillis(data.createdAt);

  // Backward compatibility with the first saved idea that used voterIds.
  const legacyVoterIds = Array.isArray(data.voterIds)
    ? data.voterIds.filter(
        (value: unknown): value is string => typeof value === "string",
      )
    : [];

  const upvoterIds = Array.isArray(data.upvoterIds)
    ? data.upvoterIds.filter(
        (value: unknown): value is string => typeof value === "string",
      )
    : legacyVoterIds;

  const downvoterIds = Array.isArray(data.downvoterIds)
    ? data.downvoterIds.filter(
        (value: unknown): value is string => typeof value === "string",
      )
    : [];

  const commentItems = Array.isArray(data.commentItems)
    ? data.commentItems
        .map(normalizeComment)
        .filter(
          (comment: RoadmapComment | null): comment is RoadmapComment =>
            comment !== null,
        )
    : [];

  const voteDirection =
    currentUserId && upvoterIds.includes(currentUserId)
      ? "up"
      : currentUserId && downvoterIds.includes(currentUserId)
        ? "down"
        : null;

  return {
    id: ideaSnapshot.id,
    title:
      typeof data.title === "string" && data.title.trim()
        ? data.title
        : "Untitled idea",
    description:
      typeof data.description === "string" ? data.description : "",
    votes:
      typeof data.votes === "number"
        ? data.votes
        : upvoterIds.length - downvoterIds.length,
    comments:
      typeof data.comments === "number"
        ? data.comments
        : commentItems.length,
    status: normalizeStatus(data.status),
    category: normalizeCategory(data.category),
    author: "Anonymous",
    authorId:
      typeof data.authorId === "string" ? data.authorId : undefined,
    date: formatRoadmapDate(createdAtMs),
    commentItems,
    voteDirection,
    createdAtMs,
    upvoterIds,
    downvoterIds,
  };
}

export default function RoadmapPanel({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [ideas, setIdeas] = useState<RoadmapIdea[]>([]);
  const [activeTab, setActiveTab] = useState<"ideas" | "announcements">(
    "ideas",
  );
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<"Trending" | "Latest" | "Most votes">(
    "Trending",
  );
  const [showSortMenu, setShowSortMenu] = useState(false);
  const sortMenuRef = useRef<HTMLDivElement>(null);
  const [showCategoryMenu, setShowCategoryMenu] = useState(false);
  const categoryMenuRef = useRef<HTMLDivElement>(null);
  const ideaInputRef = useRef<HTMLTextAreaElement>(null);
  const [description, setDescription] = useState("");
  const [ideaCategory, setIdeaCategory] = useState<RoadmapCategory>("Feature");
  const [ideaNotice, setIdeaNotice] = useState("");
  const [selectedIdeaId, setSelectedIdeaId] = useState<string | null>(null);
  const [commentBody, setCommentBody] = useState("");
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const currentUserName = "Anonymous";
  const [authReady, setAuthReady] = useState(false);
  const [ideasLoading, setIdeasLoading] = useState(true);
  const [ideasError, setIdeasError] = useState("");
  const [isSubmittingIdea, setIsSubmittingIdea] = useState(false);
  const [, setRelativeTimeTick] = useState(0);

  const visibleIdeas = useMemo(() => {
    const normalized = query.trim().toLowerCase();

    const filtered = ideas.filter(
      (idea) =>
        !normalized ||
        idea.title.toLowerCase().includes(normalized) ||
        idea.description.toLowerCase().includes(normalized),
    );

    return [...filtered].sort((a, b) => {
      if (sort === "Latest") {
        return (b.createdAtMs ?? 0) - (a.createdAtMs ?? 0);
      }
      return b.votes - a.votes;
    });
  }, [ideas, query, sort]);

  const selectedIdea = ideas.find((idea) => idea.id === selectedIdeaId) || null;

  useEffect(() => {
    return onAuthStateChanged(auth, (user) => {
      setCurrentUserId(user?.uid ?? null);
      setAuthReady(true);
    });
  }, []);

  useEffect(() => {
    const intervalId = window.setInterval(() => {
      setRelativeTimeTick((current) => current + 1);
    }, 30_000);

    return () => {
      window.clearInterval(intervalId);
    };
  }, []);

  useEffect(() => {
    if (!authReady) return;

    if (!currentUserId) {
      setIdeas([]);
      setIdeasLoading(false);
      setIdeasError("You need to be signed in to view roadmap ideas.");
      return;
    }

    const ideasRef = roadmapIdeasCollection();
    let cancelled = false;

    setIdeasLoading(true);
    setIdeasError("");

    void getDocsFromServer(ideasRef)
      .then((snapshot) => {
        if (cancelled) return;
        setIdeas(
          snapshot.docs.map((ideaSnapshot) =>
            roadmapIdeaFromSnapshot(ideaSnapshot, currentUserId),
          ),
        );
        setIdeasLoading(false);
      })
      .catch((error) => {
        if (cancelled) return;
        console.error("Failed to fetch roadmap ideas:", error);
        setIdeasError(
          error instanceof Error ? error.message : "Could not load roadmap ideas.",
        );
        setIdeasLoading(false);
      });

    const unsubscribe = onSnapshot(
      ideasRef,
      (snapshot) => {
        if (cancelled) return;

        const nextIdeas = snapshot.docs.map((ideaSnapshot) =>
          roadmapIdeaFromSnapshot(ideaSnapshot, currentUserId),
        );

        setIdeas(nextIdeas);
        setIdeasLoading(false);
        setIdeasError("");

        setSelectedIdeaId((current) =>
          current && nextIdeas.some((idea) => idea.id === current)
            ? current
            : null,
        );
      },
      (error) => {
        if (cancelled) return;
        console.error("Failed to listen for roadmap ideas:", error);
        setIdeasError(
          error instanceof Error ? error.message : "Could not sync roadmap ideas.",
        );
        setIdeasLoading(false);
      },
    );

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [authReady, currentUserId]);

  useEffect(() => {
    if (!showSortMenu) return;

    function handleClickOutside(event: MouseEvent) {
      if (
        sortMenuRef.current &&
        !sortMenuRef.current.contains(event.target as Node)
      ) {
        setShowSortMenu(false);
      }
    }

    document.addEventListener("mousedown", handleClickOutside);

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [showSortMenu]);

  useEffect(() => {
    if (!showCategoryMenu) return;

    function handleCategoryClickOutside(event: MouseEvent) {
      if (
        categoryMenuRef.current &&
        !categoryMenuRef.current.contains(event.target as Node)
      ) {
        setShowCategoryMenu(false);
      }
    }

    document.addEventListener("mousedown", handleCategoryClickOutside);

    return () => {
      document.removeEventListener("mousedown", handleCategoryClickOutside);
    };
  }, [showCategoryMenu]);

  async function voteIdea(id: string, direction: "up" | "down") {
    if (!currentUserId) return;

    const ideaRef = doc(db, ...ROADMAP_IDEAS_PATH, id);

    try {
      await runTransaction(db, async (transaction) => {
        const snapshot = await transaction.get(ideaRef);
        if (!snapshot.exists()) return;

        const data = snapshot.data();

        const legacyVoterIds = Array.isArray(data.voterIds)
          ? data.voterIds.filter(
              (value: unknown): value is string => typeof value === "string",
            )
          : [];

        let upvoterIds = Array.isArray(data.upvoterIds)
          ? data.upvoterIds.filter(
              (value: unknown): value is string => typeof value === "string",
            )
          : legacyVoterIds;

        let downvoterIds = Array.isArray(data.downvoterIds)
          ? data.downvoterIds.filter(
              (value: unknown): value is string => typeof value === "string",
            )
          : [];

        const alreadyUp = upvoterIds.includes(currentUserId);
        const alreadyDown = downvoterIds.includes(currentUserId);

        const isOwnIdea = data.authorId === currentUserId;

        if (direction === "up") {
          if (alreadyUp) {
            // One upvote maximum per logged-in user.
            return;
          }

          if (alreadyDown) {
            // First move back to neutral.
            downvoterIds = downvoterIds.filter(
              (userId) => userId !== currentUserId,
            );
          } else {
            // Neutral -> one upvote.
            upvoterIds = [
              ...upvoterIds.filter((userId) => userId !== currentUserId),
              currentUserId,
            ];
          }
        } else {
          if (isOwnIdea) {
            // Reddit-style behavior for the creator:
            // their new post starts with their own +1.
            // Clicking down once may remove that +1 and make it 0,
            // but the creator can NEVER downvote their own post to -1.
            if (alreadyUp) {
              upvoterIds = upvoterIds.filter(
                (userId) => userId !== currentUserId,
              );
            } else {
              return;
            }
          } else {
            if (alreadyDown) {
              // One downvote maximum per logged-in user.
              return;
            }

            if (alreadyUp) {
              // Opposite direction first returns this user's vote to neutral.
              upvoterIds = upvoterIds.filter(
                (userId) => userId !== currentUserId,
              );
            } else {
              // Neutral -> one downvote.
              downvoterIds = [
                ...downvoterIds.filter((userId) => userId !== currentUserId),
                currentUserId,
              ];
            }
          }
        }

        transaction.update(ideaRef, {
          upvoterIds,
          downvoterIds,
          voterIds: upvoterIds,
          votes: upvoterIds.length - downvoterIds.length,
          updatedAt: serverTimestamp(),
        });
      });
    } catch (error) {
      console.error("Failed to vote on roadmap idea:", error);
    }
  }

  async function submitIdea() {
    const body = description.trim();
    if (!body || !currentUserId || isSubmittingIdea) return;

    setIdeaNotice("");

    const firstLine =
      body.split("\n").find((line) => line.trim())?.trim() || body;

    const cleanTitle =
      firstLine.length > 88
        ? `${firstLine.slice(0, 85).trimEnd()}...`
        : firstLine;

    setIsSubmittingIdea(true);

    try {
      await addDoc(roadmapIdeasCollection(), {
        title: cleanTitle,
        description: body,
        votes: 1,
        voterIds: [currentUserId],
        upvoterIds: [currentUserId],
        downvoterIds: [],
        comments: 0,
        status: "Considering",
        category: ideaCategory,
        author: "Anonymous",
        authorId: currentUserId,
        commentItems: [],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      setDescription("");
      setIdeaCategory("Feature");

      requestAnimationFrame(() => {
        ideaInputRef.current?.focus();
      });
    } catch (error) {
      console.error("Failed to save roadmap idea:", error);
      setIdeaNotice(
        error instanceof Error
          ? error.message
          : "Could not submit your idea. Please try again.",
      );
    } finally {
      setIsSubmittingIdea(false);
    }
  }

  async function submitComment() {
    const body = commentBody.trim();
    if (!selectedIdeaId || !body || !currentUserId) return;

    const ideaRef = doc(db, ...ROADMAP_IDEAS_PATH, selectedIdeaId);
    const createdAtMs = Date.now();

    const comment: RoadmapComment = {
      id: `comment-${createdAtMs}-${Math.random().toString(36).slice(2, 8)}`,
      author: "Anonymous",
      authorId: currentUserId,
      body,
      date: "Just now",
      createdAtMs,
    };

    try {
      await updateDoc(ideaRef, {
        commentItems: arrayUnion(comment),
        comments: increment(1),
        updatedAt: serverTimestamp(),
      });

      setCommentBody("");
    } catch (error) {
      console.error("Failed to save roadmap comment:", error);
    }
  }

  return (
    <AnimatePresence>
      {open ? (
        <>
          <motion.button
            type="button"
            aria-label="Close roadmap backdrop"
            onClick={onClose}
            className="fixed inset-0 z-[999997]"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18, ease: "easeOut" }}
          />

      <motion.aside
        className="fixed inset-y-0 right-0 z-[999998] mr-[8px] mt-[5px] h-[98.8%] w-full max-w-[810px] overflow-hidden rounded-[12px] border-l border-[#E6E6E8] bg-white text-[#575757] shadow-[0_20px_80px_rgba(15,23,42,0.10)]"
        initial={{ x: "100%", opacity: 0 }}
        animate={{ x: 0, opacity: 1 }}
        exit={{ x: "100%", opacity: 0 }}
        transition={{
          type: "spring",
          stiffness: 360,
          damping: 34,
          mass: 0.8,
        }}
      >
            <div className="relative flex h-full w-full items-center justify-center overflow-hidden">
              <div className="absolute inset-x-0 top-0 z-10 flex h-[73px] items-center justify-between border-b border-[#ECECEE] bg-white px-6">
                <div className="flex items-center gap-2">
                  {selectedIdea ? (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedIdeaId(null);
                        setCommentBody("");
                      }}
                      className="flex h-8 w-8 items-center justify-center rounded-[8px] text-gray-400 transition hover:bg-gray-50 hover:text-gray-700"
                      aria-label="Back to ideas"
                    >
                      <ChevronLeft className="h-4 w-4" strokeWidth={1.8} />
                    </button>
                  ) : null}

                  <h2 className="text-base font-medium text-[#575757]">
                    Bantico roadmap
                  </h2>
                </div>

                <div className="flex items-center gap-2">
               

                  <button
                    type="button"
                    onClick={onClose}
                    className="flex h-8 w-8 items-center justify-center rounded-[8px] text-[#575757] opacity-70 transition hover:bg-gray-50 hover:opacity-100"
                    aria-label="Close roadmap panel"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="flex h-full w-full max-w-[560px] flex-col overflow-y-auto px-6 pb-[118px] pt-[93px] [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
                {selectedIdea ? (
                  <div className="relative flex flex-1 flex-col justify-center pb-[118px] pt-6">
                    <div className="flex items-start justify-between gap-5">
                      <div className="min-w-0 flex-1">
                        <div className="flex h-11 w-11 items-center justify-center rounded-full border border-[#E8E5FF] bg-[#fff] text-[#8677FF]">
                          <ThumbsUp className="h-5 w-5" strokeWidth={1.9} />
                        </div>

                        <h3 className="mt-5 text-[30px] font-medium leading-[1.05] tracking-[-0.055em] text-gray-900">
                          {selectedIdea.title}
                        </h3>
                        <p className="mt-3 max-w-[620px] text-[14px] leading-[1.55] text-[#8c8c8c]">
                          {selectedIdea.description}
                        </p>
                      </div>

                      <div className="flex h-[62px] w-[62px] shrink-0 flex-col items-center justify-center rounded-[12px] border border-[#ECECEE] bg-white text-center shadow-[0_1px_2px_rgba(24,39,75,0.04)]">
                        <button
                          type="button"
                          onClick={() => voteIdea(selectedIdea.id, "up")}
                          aria-label="Upvote idea"
                          aria-pressed={selectedIdea.voteDirection === "up"}
                          className={[
                            "grid h-[18px] w-8 place-items-center rounded-[5px] transition",
                            selectedIdea.voteDirection === "up"
                              ? "text-[#8677FF]"
                              : "text-[#8c8c8c] hover:bg-gray-50 hover:text-[#575757]",
                          ].join(" ")}
                        >
                          <ChevronUp className="h-4 w-4" strokeWidth={2} />
                        </button>

                        <strong className="my-0.5 text-[15px] font-semibold leading-none text-[#575757]">
                          {selectedIdea.votes}
                        </strong>

                        <button
                          type="button"
                          onClick={() => voteIdea(selectedIdea.id, "down")}
                          aria-label="Downvote idea"
                          aria-pressed={selectedIdea.voteDirection === "down"}
                          className={[
                            "grid h-[18px] w-8 place-items-center rounded-[5px] transition",
                            selectedIdea.voteDirection === "down"
                              ? "text-[#8677FF]"
                              : "text-[#8c8c8c] hover:bg-gray-50 hover:text-[#575757]",
                          ].join(" ")}
                        >
                          <VoteChevronDown className="h-4 w-4" strokeWidth={2} />
                        </button>
                      </div>
                    </div>

                    <div className="mt-8 grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div className="rounded-[12px] border border-[#ECECEE] bg-white p-4 ">
                        <div className="flex items-center gap-2 text-[12px] font-medium text-[#8c8c8c]">
                          <LinkSquare className="h-4 w-4" strokeWidth={1.7} />
                          Status
                        </div>
                        <div className="mt-2 text-[14px] font-medium text-[#24242A]">
                          {selectedIdea.status}
                        </div>
                      </div>

                      <div className="rounded-[12px] border border-[#ECECEE] bg-white p-4 ">
                          <div className="flex items-center gap-2 text-[12px] font-medium text-[#8c8c8c]">
                            <ContactRound className="h-4 w-4" strokeWidth={1.7} />
                            Submitted by
                          </div>
                          <div className="mt-2 flex items-center gap-2 text-[14px] font-medium text-[#24242A]">
                            <span className="h-6 w-6 shrink-0">
                              <Avatar
                                size={24}
                                name={selectedIdea.authorId || selectedIdea.id}
                                colors={[
                                  "#bf8de8",
                                  "#a8c7f0",
                                  "#fbcbcb",
                                  "#656eec",
                                  "#aea8ff",
                                ]}
                                variant="pixel"
                              />
                            </span>
                            Anonymous
                          </div>
                        </div>

                      <div className="rounded-[12px] border border-[#ECECEE] bg-white p-4 ">
                        <div className="flex items-center gap-2 text-[12px] font-medium text-[#8c8c8c]">
                          <ListTodo className="h-4 w-4" strokeWidth={1.7} />
                          Submitted
                        </div>
                        <div className="mt-2 text-[14px] font-medium text-[#24242A]">
                          {formatRoadmapDate(selectedIdea.createdAtMs ?? 0)}
                        </div>
                      </div>

                      <div className="rounded-[12px] border border-[#ECECEE] bg-white p-4 ">
                        <div className="flex items-center gap-2 text-[12px] font-medium text-[#8c8c8c]">
                          <MapIcon className="h-4 w-4" strokeWidth={1.7} />
                          Topic
                        </div>
                        <div className="mt-2 text-[14px] font-medium text-[#24242A]">
                          {selectedIdea.category}
                        </div>
                      </div>
                    </div>

                    <div className="mt-8 border-t border-[#ECECEE] pt-7">
                      <div className="flex items-center justify-between gap-3">
                        <div>
                          <h4 className="text-[15px] font-semibold tracking-[-0.03em] text-[#24242A]">
                            Comments
                          </h4>
                          <p className="mt-1 text-[12px] text-[#8c8c8c]">
                            Share feedback or add more context to this idea.
                          </p>
                        </div>
                        <span className="rounded-full bg-[#F7F7F8] px-2.5 py-1 text-[11px] font-semibold text-[#77797d]">
                          {selectedIdea.comments}
                        </span>
                      </div>



                      {selectedIdea.commentItems.length ? (
                        <div className="mt-5 space-y-3">
                          {selectedIdea.commentItems.map((comment) => (
                            <article
                              key={comment.id}
                              className="rounded-[12px] border border-[#ECECEE] bg-white p-4 "
                            >
                              <div className="flex items-start gap-3">
                               <span className="h-9 w-9 shrink-0">
                                  <Avatar
                                    size={25}
                                    name={comment.authorId || comment.id}
                                    colors={[
                                      "#bf8de8",
                                      "#a8c7f0",
                                      "#fbcbcb",
                                      "#656eec",
                                      "#aea8ff",
                                    ]}
                                    variant="pixel"
                                  />
                                </span>
                                <div className="min-w-0 flex-1">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <p className="text-[13px] font-semibold text-[#24242A]">
                                      Anonymous
                                    </p>
                                    <span className="text-[11px] text-[#8c8c8c]">
                                      {formatRoadmapDate(comment.createdAtMs ?? 0)}
                                    </span>
                                  </div>
                                  <p className=" whitespace-pre-wrap text-[13px] leading-[1.55] text-[#575757]">
                                    {comment.body}
                                  </p>
                                </div>
                              </div>
                            </article>
                          ))}
                        </div>
                      ) : (
                        <div className="mt-5 rounded-[12px] border border-dashed border-[#D9D9DE] px-5 py-10 text-center">
                          <MessagesSquare className="mx-auto h-5 w-5 text-[#A8A8AE]" strokeWidth={1.7} />
                          <p className="mt-2 text-[13px] text-[#8c8c8c]">
                            Be the first to comment on this idea.
                          </p>
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="relative flex min-h-full flex-col py-4">
                    <div className="flex flex-wrap items-end justify-between gap-5">
                      <div>
                        <h3 className="text-[30px] font-medium leading-[1.05] tracking-[-0.055em] text-gray-900">
                          Bantico roadmap
                        </h3>
                        <p className="mt-3 max-w-[560px] text-[14px] leading-[1.55] text-[#8c8c8c]">
                          Suggest a feature and vote on what Bantico should build next.
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => ideaInputRef.current?.focus()}
                        className="inline-flex h-8 items-center justify-center gap-1.5 rounded-[6px] border border-[#E6E6E6] bg-white px-3 text-[13px] font-medium text-[#4A4A4A] shadow-[0_1px_1px_rgba(0,0,0,0.02)] transition hover:bg-[#F7F7F7] hover:text-[#1F1F1F] active:bg-[#F1F1F1]"
                      >
                        <Plus className="h-4 w-4" strokeWidth={2} />
                        Add idea
                      </button>
                    </div>

                    <div className="mt-7 flex items-center gap-6 border-b border-[#ECECEE]">
                      {(["ideas", "announcements"] as const).map((tab) => {
                        const active = activeTab === tab;
                        return (
                          <button
                            key={tab}
                            type="button"
                            onClick={() => setActiveTab(tab)}
                            className={[
                              "relative pb-3 text-[13px] font-semibold capitalize transition",
                              active ? "text-[#24242A]" : "text-[#8c8c8c] hover:text-[#575757]",
                            ].join(" ")}
                          >
                            {tab}
                            {active ? (
                              <span className="absolute inset-x-0 bottom-[-1px] h-[1px] rounded-full bg-[#000]" />
                            ) : null}
                          </button>
                        );
                      })}
                    </div>

                    {activeTab === "ideas" ? (
                      <>
                        <div className="mt-5 flex flex-wrap items-center gap-3">
                          <div className="group relative flex h-10 min-w-[260px] flex-1 overflow-hidden rounded-lg bg-white before:pointer-events-none before:absolute before:inset-0 before:rounded-[inherit] before:ring-1 before:ring-inset before:ring-[#ebebeb] before:transition has-[input:focus]:shadow-[0_0_0_2px_rgba(0,0,0,0.08)] has-[input:focus]:before:ring-[#1c1c1c]">
                            <div className="flex w-full items-center px-3 transition hover:bg-gray-50">
                              <Search className="mr-2 h-4 w-4 shrink-0 text-[#8c8c8c]" strokeWidth={1.8} />
                              <input
                                value={query}
                                onChange={(event) => setQuery(event.target.value)}
                                placeholder="Search ideas"
                                className="h-full min-w-0 flex-1 bg-transparent text-sm text-[#575757] outline-none placeholder:text-[#8c8c8c]"
                              />
                            </div>
                          </div>

                          <div ref={sortMenuRef} className="relative">
                            <button
                              type="button"
                              onClick={() => setShowSortMenu((current) => !current)}
                              className="inline-flex h-8 items-center rounded-[6px] border border-[#E6E6E6] bg-white px-3 text-[13px] font-medium text-[#4A4A4A] shadow-[0_1px_1px_rgba(0,0,0,0.02)] transition hover:bg-[#F7F7F7] hover:text-[#1F1F1F] active:bg-[#F1F1F1]"
                            >
                              {sort}
                              <ChevronDown className="ml-2 h-4 w-4" />
                            </button>

                            {showSortMenu ? (
                              <div className="absolute right-0 top-[calc(100%+6px)] z-30 min-w-[132px] rounded-[8px] border border-[#E6E6E6] bg-white p-1 shadow-[0_8px_24px_rgba(0,0,0,0.10)]">
                                {(["Trending", "Latest", "Most votes"] as const).map((option) => (
                                  <button
                                    key={option}
                                    type="button"
                                    onClick={() => {
                                      setSort(option);
                                      setShowSortMenu(false);
                                    }}
                                    className={[
                                      "flex h-8 w-full items-center rounded-[6px] px-2.5 text-left text-[13px] font-medium transition",
                                      sort === option
                                        ? "bg-[#F5F5F5] text-[#1F1F1F]"
                                        : "bg-white text-[#4A4A4A] hover:bg-[#F7F7F7] hover:text-[#1F1F1F]",
                                    ].join(" ")}
                                  >
                                    {option}
                                  </button>
                                ))}
                              </div>
                            ) : null}
                          </div>
                        </div>

                        <div className="mt-5 space-y-3 pb-[24px]">
                          {ideasLoading ? (
                            <div className="rounded-[12px] border border-dashed border-[#D9D9DE] px-5 py-10 text-center">
                              <p className="text-[13px] text-[#8c8c8c]">
                                Loading ideas...
                              </p>
                            </div>
                          ) : ideasError ? (
                            <div className="rounded-[12px] border border-dashed border-[#E6B8B3] px-5 py-10 text-center">
                              <p className="text-[13px] text-[#B42318]">
                                {ideasError}
                              </p>
                            </div>
                          ) : visibleIdeas.length === 0 ? (
                            <div className="rounded-[12px] border border-dashed border-[#D9D9DE] px-5 py-10 text-center">
                              <MessagesSquare
                                className="mx-auto h-5 w-5 text-[#A8A8AE]"
                                strokeWidth={1.7}
                              />
                              <p className="mt-2 text-[13px] text-[#8c8c8c]">
                                No ideas yet.
                              </p>
                            </div>
                          ) : null}

                          {visibleIdeas.map((idea) => (
                            <article
                              key={idea.id}
                              onClick={() => setSelectedIdeaId(idea.id)}
                              className="group grid cursor-pointer grid-cols-[56px_minmax(0,1fr)] gap-4 rounded-[12px] border border-[#ECECEE] bg-white p-4 transition hover:bg-gray-50/70"
                            >
                              <div className="flex h-[56px] w-[56px] flex-col items-center justify-center rounded-[10px] border border-[#ECECEE] bg-white text-center group-hover:bg-white">
                                <button
                                  type="button"
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    void voteIdea(idea.id, "up");
                                  }}
                                  aria-label="Upvote idea"
                                  aria-pressed={idea.voteDirection === "up"}
                                  className={[
                                    "grid h-[17px] w-8 place-items-center rounded-[4px] transition",
                                    idea.voteDirection === "up"
                                      ? "text-[#8677FF]"
                                      : "text-[#8c8c8c] hover:bg-gray-50 hover:text-[#575757]",
                                  ].join(" ")}
                                >
                                  <ChevronUp className="h-3.5 w-3.5" strokeWidth={2} />
                                </button>

                                <strong className="my-0.5 text-[14px] font-semibold leading-none text-[#575757]">
                                  {idea.votes}
                                </strong>

                                <button
                                  type="button"
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    void voteIdea(idea.id, "down");
                                  }}
                                  aria-label="Downvote idea"
                                  aria-pressed={idea.voteDirection === "down"}
                                  className={[
                                    "grid h-[17px] w-8 place-items-center rounded-[4px] transition",
                                    idea.voteDirection === "down"
                                      ? "text-[#8677FF]"
                                      : "text-[#8c8c8c] hover:bg-gray-50 hover:text-[#575757]",
                                  ].join(" ")}
                                >
                                  <VoteChevronDown className="h-3.5 w-3.5" strokeWidth={2} />
                                </button>
                              </div>

                              <div className="min-w-0">
                                <div className="flex items-start justify-between gap-4">
                                  <div className="min-w-0">
                                    <h4 className="text-[14px] font-semibold tracking-[-0.02em] text-[#24242A]">
                                      {idea.title}
                                    </h4>
                                    <p className="mt-1 line-clamp-2 text-[13px] leading-[1.5] text-[#8c8c8c]">
                                      {idea.description}
                                    </p>
                                  </div>
                                  <span className="shrink-0 rounded-full bg-[#F7F7F8] px-2.5 py-1 text-[11px] font-semibold text-[#77797d]">
                                    {idea.status}
                                  </span>
                                </div>

                                <div className="mt-3 flex items-center justify-between gap-3">
                                  <div className="flex min-w-0 items-center gap-2">
                                    <span className="h-5 w-5 shrink-0">
                                      <Avatar
                                        size={20}
                                        name={idea.authorId || idea.id}
                                        colors={[
                                          "#bf8de8",
                                          "#a8c7f0",
                                          "#fbcbcb",
                                          "#656eec",
                                          "#aea8ff",
                                        ]}
                                        variant="pixel"
                                      />
                                    </span>
                                    <span className="truncate text-[11px] font-medium text-[#8c8c8c]">
                                      {idea.category}
                                    </span>
                                  </div>

                                  <span className="flex items-center gap-1.5 text-[11px] text-[#8c8c8c]">
                                    <MessagesSquare className="h-3.5 w-3.5" strokeWidth={1.7} />
                                    {idea.comments}
                                  </span>
                                </div>
                              </div>
                            </article>
                          ))}
                        </div>
                      </>
                    ) : (
                      <div className="mt-5 flex flex-1 items-center justify-center rounded-[12px] border border-dashed border-[#D9D9DE] px-6 py-16 text-center">
                        <div>
                          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full border border-[#E8E5FF] bg-[#fff] text-[#8677FF]">
                            <MapIcon className="h-5 w-5" strokeWidth={1.8} />
                          </div>
                          <h3 className="mt-4 text-[16px] font-semibold text-[#24242A]">
                            Announcements are coming soon
                          </h3>
                          <p className="mx-auto mt-2 max-w-[360px] text-[13px] leading-[1.55] text-[#8c8c8c]">
                            Shipped features and product updates will appear here.
                          </p>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              


              {selectedIdea ? (
                <div className="absolute inset-x-0 bottom-0 z-20 flex justify-center bg-white/95 px-6 pb-4 pt-3 backdrop-blur-sm">
                  <form
                    onSubmit={(event) => {
                      event.preventDefault();
                      void submitComment();
                    }}
                    className="w-full max-w-[512px] rounded-[12px] border border-[#ECECEE] bg-white px-3.5 pb-2.5 pt-3 shadow-[0_-4px_20px_rgba(24,39,75,0.06),0_1px_2px_rgba(24,39,75,0.04)]"
                  >
                    <textarea
                      value={commentBody}
                      onChange={(event) => setCommentBody(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" && !event.shiftKey) {
                          event.preventDefault();
                          event.currentTarget.form?.requestSubmit();
                        }
                      }}
                      rows={1}
                      placeholder="Add a comment..."
                      className="block h-[30px] max-h-[120px] w-full resize-none bg-transparent px-[1px] py-[3px] text-[15px] font-[425] leading-6 text-black/[0.85] outline-none placeholder:text-black/30"
                    />

                    <div className="flex h-7 items-center justify-end">
                  
                      <div className="flex items-center gap-1">
                     
                        <button
                          type="submit"
                          aria-label="Submit comment"
                          disabled={!commentBody.trim() || !currentUserId}
                          className="grid h-7 w-7 place-items-center rounded-[7px] bg-[#6250EE] text-white transition enabled:hover:bg-[#5745dc] disabled:cursor-default disabled:bg-black/[0.05] disabled:text-black/20"
                        >
                          <Send12 className="h-[14px] w-[14px]" strokeWidth={1.8} />
                        </button>
                      </div>
                    </div>
                  </form>
                </div>
              ) : null}

              {!selectedIdea && activeTab === "ideas" ? (
                <div className="absolute inset-x-0 bottom-0 z-20 flex flex-col items-center bg-white/95 px-6 pb-4 pt-3 backdrop-blur-sm">
                  <form
                    onSubmit={(event) => {
                      event.preventDefault();
                      void submitIdea();
                    }}
                    className="w-full max-w-[512px] rounded-[12px] border border-[#ECECEE] bg-white px-3.5 pb-2.5 pt-3 shadow-[0_-4px_20px_rgba(24,39,75,0.06),0_1px_2px_rgba(24,39,75,0.04)]"
                  >
                    <textarea
                      ref={ideaInputRef}
                      value={description}
                      onChange={(event) => {
                        setDescription(event.target.value);
                        if (ideaNotice) {
                          setIdeaNotice("");
                        }
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" && !event.shiftKey) {
                          event.preventDefault();
                          event.currentTarget.form?.requestSubmit();
                        }
                      }}
                      rows={1}
                      placeholder="Suggest an idea for Bantico"
                      className="block h-[30px] max-h-[120px] w-full resize-none bg-transparent px-[1px] py-[3px] text-[15px] font-[425] leading-6 text-black/[0.85] outline-none placeholder:text-black/30"
                    />

                    <div className="flex h-7 items-center justify-between">
                      <div className="flex items-center gap-0.5">
                        <div ref={categoryMenuRef} className="relative">
                          <button
                            type="button"
                            onClick={() =>
                              setShowCategoryMenu((current) => !current)
                            }
                            aria-haspopup="menu"
                            aria-expanded={showCategoryMenu}
                            aria-label="Idea category"
                            className="inline-flex h-7 items-center gap-1.5 rounded-[6px] bg-transparent px-2 text-[13px] font-medium text-black/60 transition hover:bg-black/[0.04]"
                          >
                            {ideaCategory}
                            <ChevronDown
                              className="h-3.5 w-3.5 text-black/40"
                              strokeWidth={1.8}
                            />
                          </button>

                          {showCategoryMenu ? (
                            <div
                              role="menu"
                              className="absolute bottom-[calc(100%+7px)] left-0 z-40 min-w-[155px] rounded-[9px] border border-[#E6E6E6] bg-white p-1.5 shadow-[0_10px_30px_rgba(0,0,0,0.12)]"
                            >
                              {(
                                [
                                  "Feature",
                                  "Improvement",
                                  "Integration",
                                  "Bug",
                                  "UI / UX",
                                  "Automation",
                                  "Other",
                                ] as RoadmapCategory[]
                              ).map((category) => (
                                <button
                                  key={category}
                                  type="button"
                                  role="menuitem"
                                  onClick={() => {
                                    setIdeaCategory(category);
                                    setShowCategoryMenu(false);
                                  }}
                                  className={[
                                    "flex h-8 w-full items-center rounded-[6px] px-2.5 text-left text-[13px] font-medium transition",
                                    ideaCategory === category
                                      ? "bg-[#F5F5F5] text-[#24242A]"
                                      : "bg-white text-[#575757] hover:bg-[#F7F7F7] hover:text-[#24242A]",
                                  ].join(" ")}
                                >
                                  {category}
                                </button>
                              ))}
                            </div>
                          ) : null}
                        </div>

                       
                      </div>

                      <div className="flex items-center gap-1">
                       
                        <button
                          type="submit"
                          aria-label="Submit roadmap idea"
                          disabled={
                            !description.trim() ||
                            !authReady ||
                            !currentUserId ||
                            isSubmittingIdea
                          }
                          className="grid h-7 w-7 place-items-center rounded-[7px] bg-[#6250EE] text-white transition enabled:hover:bg-[#5745dc] disabled:cursor-default disabled:bg-black/[0.05] disabled:text-black/20"
                        >
                          <Send12 className="h-[14px] w-[14px]" strokeWidth={1.8} />
                        </button>
                      </div>
                    </div>
                  </form>

                  {ideaNotice ? (
                    <p className="mt-1.5 w-full max-w-[512px] px-1 text-[11px] text-[#9A6B35]">
                      {ideaNotice}
                    </p>
                  ) : null}
                </div>
              ) : null}

            </div>
          </motion.aside>
        </>
      ) : null}
    </AnimatePresence>
  );
}