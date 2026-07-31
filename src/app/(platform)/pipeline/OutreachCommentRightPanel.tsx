"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { AtSign, ChevronLeft, SendHorizontal, Smile, X } from "lucide-react";
import { getAuth, onAuthStateChanged, type User } from "firebase/auth";
import {
  addDoc,
  collection,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  type DocumentData,
} from "firebase/firestore";
import { useSearchParams } from "next/navigation";

import { app, db } from "@/lib/firebaseClient";
import { useBanticoScope } from "@/app/(platform)/BanticoScopeProvider";

export type OutreachPanelLead = {
  id: string;
  name: string;
  company: string;
  website?: string;
  email?: string;
  location?: string;
  source: string;
  stage: string;
  lastContacted: string | null;
  notes: string;
  assignedTo: string;
  contactName?: string;
  priority?: string;
  priorityColor?: string;
  contractValue?: string;
  projectedCloseDate?: string | null;
  closeConfidence?: number;
  closeLostReason?: string;
  revenue?: string;
  projectId?: string | null;
};

export type OutreachPanelStage = {
  id: string;
  label: string;
  dot: string;
  stages: string[];
  defaultStage: string;
};

export type OutreachTeamMember = {
  id: string;
  name: string;
  email?: string;
  role?: string;
  photoURL?: string;
};

type OutreachComment = {
  id: string;
  body: string;
  authorName: string;
  authorUid?: string;
  authorEmail?: string;
  createdAt: unknown;
};

type OutreachCommentRightPanelProps = {
  open: boolean;
  lead: OutreachPanelLead | null;
  ownerUidForReads: string;
  outreachListId: string;
  projectId?: string | null;
  teamMembers?: OutreachTeamMember[];
  pipelineColumns: OutreachPanelStage[];
  onClose: () => void;
  onUpdate: (id: string, data: Record<string, unknown>) => Promise<void> | void;
  onDelete: (id: string) => Promise<void> | void;
};

const PANEL_TRANSITION = {
  type: "spring",
  stiffness: 360,
  damping: 34,
  mass: 0.8,
} as const;

const EMOJI_OPTIONS = [
  "👍",
  "🙏",
  "🔥",
  "✅",
  "👀",
  "💬",
  "📌",
  "⭐",
  "🚀",
  "💡",
  "⚠️",
  "💸",
  "🤝",
  "📅",
  "🎯",
  "❤️",
  "😄",
  "🙂",
  "😬",
  "🙌",
  "✍️",
  "📞",
  "📩",
  "🧠",
];

function cleanText(value: unknown) {
  return String(value ?? "").trim();
}

function getFirebaseUserDisplayName(user: User | null) {
  const displayName = cleanText(user?.displayName);

  if (displayName) return displayName;

  const email = cleanText(user?.email);

  if (email) return email.split("@")[0];

  return "You";
}

function getLeadCommentsCollectionRef({
  ownerUidForReads,
  projectId,
  outreachListId,
  leadId,
}: {
  ownerUidForReads: string;
  projectId?: string | null;
  outreachListId: string;
  leadId: string;
}) {
  const cleanProjectId = cleanText(projectId);

  if (cleanProjectId) {
    return collection(
      db,
      "businesses",
      ownerUidForReads,
      "Projects",
      cleanProjectId,
      "OutreachLists",
      outreachListId,
      "Leads",
      leadId,
      "comments",
    );
  }

  if (outreachListId === "sales") {
    return collection(
      db,
      "businesses",
      ownerUidForReads,
      "outreach",
      leadId,
      "comments",
    );
  }

  return collection(
    db,
    "businesses",
    ownerUidForReads,
    "OutreachLists",
    outreachListId,
    "Leads",
    leadId,
    "comments",
  );
}

function getDomain(website?: string) {
  if (!website) return "";

  return website
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .split("/")[0];
}

function getDateFromUnknown(value: unknown) {
  if (value instanceof Date) return value;

  if (
    value &&
    typeof value === "object" &&
    "toDate" in value &&
    typeof (value as { toDate?: unknown }).toDate === "function"
  ) {
    return (value as { toDate: () => Date }).toDate();
  }

  if (
    value &&
    typeof value === "object" &&
    "seconds" in value &&
    typeof (value as { seconds?: unknown }).seconds === "number"
  ) {
    return new Date((value as { seconds: number }).seconds * 1000);
  }

  if (typeof value === "string" || typeof value === "number") {
    const parsed = new Date(value);

    if (!Number.isNaN(parsed.getTime())) return parsed;
  }

  return null;
}

function formatRelativeTime(value: unknown) {
  const date = getDateFromUnknown(value);

  if (!date) return "less than a minute ago";

  const diffMs = Date.now() - date.getTime();
  const diffSeconds = Math.max(0, Math.floor(diffMs / 1000));
  const diffMinutes = Math.floor(diffSeconds / 60);
  const diffHours = Math.floor(diffMinutes / 60);
  const diffDays = Math.floor(diffHours / 24);

  if (diffSeconds < 60) return "less than a minute ago";
  if (diffMinutes === 1) return "1 minute ago";
  if (diffMinutes < 60) return `${diffMinutes} minutes ago`;
  if (diffHours === 1) return "1 hour ago";
  if (diffHours < 24) return `${diffHours} hours ago`;
  if (diffDays === 1) return "1 day ago";

  return `${diffDays} days ago`;
}

function ContactLogo({
  name,
  website,
}: {
  name: string;
  website?: string;
}) {
  const domain = getDomain(website);
  const initials = cleanText(name)
    .split(" ")
    .map((part) => part[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);

  return (
    <span className="relative inline-flex h-4 w-4 shrink-0 items-center justify-center overflow-hidden rounded-[4px] border border-[#E7E7EA] bg-white align-middle">
      {domain ? (
        <img
          src={`https://www.google.com/s2/favicons?domain=${domain}&sz=64`}
          alt=""
          className="h-3 w-3 object-contain"
          onError={(event) => {
            event.currentTarget.style.display = "none";
          }}
        />
      ) : (
        <span className="text-[8px] font-semibold text-[#777]">
          {initials || "L"}
        </span>
      )}
    </span>
  );
}

function AuthorAvatar({ name }: { name: string }) {
  const initial = cleanText(name).slice(0, 1).toUpperCase() || "Y";

  return (
    <span className="mt-[2px] inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[#F1F1F3] text-[9px] font-semibold text-[#777]">
      {initial}
    </span>
  );
}

function TeamMemberAvatar({ member }: { member: OutreachTeamMember }) {
  const initial = cleanText(member.name).slice(0, 1).toUpperCase() || "T";

  return (
    <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#F1F1F3] text-[11px] font-semibold text-[#777]">
      {member.photoURL ? (
        <img
          src={member.photoURL}
          alt=""
          className="h-full w-full object-cover"
          onError={(event) => {
            event.currentTarget.style.display = "none";
          }}
        />
      ) : (
        initial
      )}
    </span>
  );
}

function CommentItem({
  comment,
  showReplyDivider,
}: {
  comment: OutreachComment;
  showReplyDivider?: boolean;
}) {
  return (
    <div className="px-3">
      {showReplyDivider ? (
        <div className="mb-3 flex items-center gap-2">
          <span className="text-[12px] font-medium text-[#777]">1 reply</span>
          <span className="h-px flex-1 bg-[#ECECEF]" />
        </div>
      ) : null}

      <div className="flex gap-2">
        <AuthorAvatar name={comment.authorName} />

        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-baseline gap-1.5">
            <span className="truncate text-[13px] font-semibold text-[#181925]">
              {comment.authorName}
            </span>
            <span className="shrink-0 text-[12px] font-medium text-[#8A8A93]">
              {formatRelativeTime(comment.createdAt)}
            </span>
          </div>

          <p className="mt-1 whitespace-pre-wrap text-[15px] font-normal leading-[1.45] tracking-[-0.015em] text-[#181925]">
            {comment.body}
          </p>
        </div>
      </div>
    </div>
  );
}

function memberFromDoc(docId: string, data: DocumentData): OutreachTeamMember | null {
  const name =
    cleanText(data.name) ||
    cleanText(data.displayName) ||
    cleanText(data.fullName) ||
    cleanText(data.email)?.split("@")[0];

  if (!name) return null;

  return {
    id: cleanText(data.uid) || cleanText(data.userId) || docId,
    name,
    email: cleanText(data.email),
    role: cleanText(data.role),
    photoURL: cleanText(data.photoURL) || cleanText(data.avatarUrl),
  };
}

export default function OutreachCommentRightPanel({
  open,
  lead,
  ownerUidForReads,
  outreachListId,
  projectId,
  teamMembers = [],
  onClose,
}: OutreachCommentRightPanelProps) {
  const searchParams = useSearchParams();
  const scope = useBanticoScope() as any;
  const composerRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const teamSnapshotsRef = useRef<Record<string, OutreachTeamMember[]>>({});

  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [commentText, setCommentText] = useState("");
  const [comments, setComments] = useState<OutreachComment[]>([]);
  const [localComments, setLocalComments] = useState<OutreachComment[]>([]);
  const [sending, setSending] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [mentionOpen, setMentionOpen] = useState(false);
  const [fetchedTeamMembers, setFetchedTeamMembers] = useState<OutreachTeamMember[]>(
    [],
  );

  const effectiveProjectId = useMemo(() => {
    return (
      cleanText(projectId) ||
      cleanText(lead?.projectId) ||
      cleanText(scope?.projectIdForReads) ||
      cleanText(scope?.projectId) ||
      cleanText(searchParams.get("projectIdForReads")) ||
      cleanText(searchParams.get("projectId"))
    );
  }, [
    projectId,
    lead?.projectId,
    scope?.projectIdForReads,
    scope?.projectId,
    searchParams,
  ]);

  const isFakeLead = Boolean(lead?.id?.startsWith("fake-"));

  const canUseFirestore = Boolean(
    ownerUidForReads && outreachListId && lead?.id && !isFakeLead,
  );

  const currentUserName = useMemo(() => {
    return getFirebaseUserDisplayName(currentUser);
  }, [currentUser]);

  const allTeamMembers = useMemo(() => {
    const byKey = new Map<string, OutreachTeamMember>();

    const addMember = (member: OutreachTeamMember | null | undefined) => {
      if (!member) return;

      const name = cleanText(member.name);
      const email = cleanText(member.email);
      const id = cleanText(member.id) || email || name;

      if (!name || !id) return;

      byKey.set(email || id || name, {
        ...member,
        id,
        name,
        email,
      });
    };

    teamMembers.forEach(addMember);
    fetchedTeamMembers.forEach(addMember);

    if (currentUser) {
      addMember({
        id: currentUser.uid,
        name: currentUserName,
        email: cleanText(currentUser.email),
        photoURL: cleanText(currentUser.photoURL),
        role: "You",
      });
    }

    return Array.from(byKey.values());
  }, [currentUser, currentUserName, fetchedTeamMembers, teamMembers]);

  const visibleComments = canUseFirestore ? comments : localComments;

  const leadTitle =
    cleanText(lead?.company) || cleanText(lead?.name) || "this lead";

  const canSend = commentText.trim().length > 0 && !sending;

  useEffect(() => {
    const auth = getAuth(app);

    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setCurrentUser(nextUser);
    });

    return () => unsubscribe();
  }, []);

  useEffect(() => {
    function handleMouseDown(event: MouseEvent) {
      if (
        composerRef.current &&
        !composerRef.current.contains(event.target as Node)
      ) {
        setEmojiOpen(false);
        setMentionOpen(false);
      }
    }

    document.addEventListener("mousedown", handleMouseDown);

    return () => document.removeEventListener("mousedown", handleMouseDown);
  }, []);

  useEffect(() => {
    if (!ownerUidForReads) {
      setFetchedTeamMembers([]);
      return;
    }

    const teamCollections = ["Members", "TeamMembers", "members", "teamMembers"];

    const syncTeamMembers = () => {
      const merged = Object.values(teamSnapshotsRef.current).flat();
      setFetchedTeamMembers(merged);
    };

    const unsubscribes = teamCollections.map((collectionName) => {
      return onSnapshot(
        collection(db, "businesses", ownerUidForReads, collectionName),
        (snapshot) => {
          teamSnapshotsRef.current[collectionName] = snapshot.docs
            .map((memberDoc) =>
              memberFromDoc(memberDoc.id, memberDoc.data() as DocumentData),
            )
            .filter(Boolean) as OutreachTeamMember[];

          syncTeamMembers();
        },
        () => {
          teamSnapshotsRef.current[collectionName] = [];
          syncTeamMembers();
        },
      );
    });

    return () => {
      unsubscribes.forEach((unsubscribe) => unsubscribe());
      teamSnapshotsRef.current = {};
    };
  }, [ownerUidForReads]);

  useEffect(() => {
    setCommentText("");
    setLocalComments([]);
    setEmojiOpen(false);
    setMentionOpen(false);
  }, [lead?.id]);

  useEffect(() => {
    if (!lead || !canUseFirestore) {
      setComments([]);
      return;
    }

    const commentsRef = getLeadCommentsCollectionRef({
      ownerUidForReads,
      projectId: effectiveProjectId,
      outreachListId,
      leadId: lead.id,
    });

    const unsubscribe = onSnapshot(
      query(commentsRef, orderBy("createdAt", "asc")),
      (snapshot) => {
        setComments(
          snapshot.docs.map((commentDoc) => {
            const data = commentDoc.data() as DocumentData;
            const savedAuthorName = cleanText(data.authorName);

            return {
              id: commentDoc.id,
              body: cleanText(data.body),
              authorName:
                savedAuthorName && savedAuthorName !== "Alex Smith"
                  ? savedAuthorName
                  : currentUserName,
              authorUid: cleanText(data.authorUid),
              authorEmail: cleanText(data.authorEmail),
              createdAt: data.createdAt ?? null,
            };
          }),
        );
      },
      (error) => {
        console.error("Failed to fetch lead comments:", error);
        setComments([]);
      },
    );

    return () => unsubscribe();
  }, [
    canUseFirestore,
    currentUserName,
    effectiveProjectId,
    lead,
    ownerUidForReads,
    outreachListId,
  ]);

  function insertTextAtCursor(textToInsert: string) {
    const textarea = textareaRef.current;

    if (!textarea) {
      setCommentText((previous) => `${previous}${textToInsert}`);
      return;
    }

    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const before = commentText.slice(0, start);
    const after = commentText.slice(end);
    const nextValue = `${before}${textToInsert}${after}`;
    const nextCursor = start + textToInsert.length;

    setCommentText(nextValue);

    window.requestAnimationFrame(() => {
      textarea.focus();
      textarea.setSelectionRange(nextCursor, nextCursor);
    });
  }

  function handlePickEmoji(emoji: string) {
    insertTextAtCursor(emoji);
    setEmojiOpen(false);
  }

  function handlePickMention(member: OutreachTeamMember) {
    insertTextAtCursor(`@${member.name} `);
    setMentionOpen(false);
  }

  function getMentionedMembers(body: string) {
    const lowerBody = body.toLowerCase();

    return allTeamMembers
      .filter((member) => lowerBody.includes(`@${member.name.toLowerCase()}`))
      .map((member) => ({
        id: member.id,
        name: member.name,
        email: member.email || "",
      }));
  }

  async function handleAddComment() {
    if (!lead || sending) return;

    const body = commentText.trim();

    if (!body) return;

    setCommentText("");
    setEmojiOpen(false);
    setMentionOpen(false);
    setSending(true);

    const optimisticComment: OutreachComment = {
      id: `local-${Date.now()}`,
      body,
      authorName: currentUserName,
      authorUid: currentUser?.uid || "",
      authorEmail: currentUser?.email || "",
      createdAt: new Date(),
    };

    try {
      if (!canUseFirestore) {
        setLocalComments((previous) => [...previous, optimisticComment]);
        return;
      }

      await addDoc(
        getLeadCommentsCollectionRef({
          ownerUidForReads,
          projectId: effectiveProjectId,
          outreachListId,
          leadId: lead.id,
        }),
        {
          body,
          authorName: currentUserName,
          authorUid: currentUser?.uid || "",
          authorEmail: currentUser?.email || "",

          mentions: getMentionedMembers(body),

          ownerUid: ownerUidForReads,
          ownerUidForReads,
          projectId: effectiveProjectId || null,
          outreachListId,
          leadId: lead.id,

          leadName: cleanText(lead.name),
          leadCompany: cleanText(lead.company),
          leadWebsite: cleanText(lead.website),
          leadEmail: cleanText(lead.email),

          type: "lead_comment",
          active: true,
          deleted: false,

          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
      );
    } catch (error) {
      console.error("Failed to add lead comment:", error);

      setLocalComments((previous) => [...previous, optimisticComment]);
    } finally {
      setSending(false);
    }
  }

  return (
    <AnimatePresence>
      {open && lead ? (
        <>
          <motion.button
            type="button"
            aria-label="Close comments backdrop"
            className="fixed inset-0 z-[75] hidden bg-transparent md:block"
            onClick={onClose}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
          />

          <motion.aside
            className="fixed bottom-0 right-0 top-0 z-[90] flex w-full max-w-[360px] flex-col overflow-hidden bg-white shadow-[-20px_0_60px_rgba(0,0,0,0.08)] sm:bottom-[8px] sm:right-[8px] sm:top-[8px] sm:rounded-[18px] sm:border sm:border-[#EDEDEF]"
            initial={{ x: 380, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: 380, opacity: 0 }}
            transition={PANEL_TRANSITION}
          >
            <div className="flex h-[48px] shrink-0 items-center border-b border-[#ECECEF] px-3">
              <button
                type="button"
                onClick={onClose}
                className="mr-2 flex h-7 w-7 items-center justify-center rounded-[7px] text-[#777] transition hover:bg-[#F6F6F8] hover:text-[#181925]"
                aria-label="Back"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>

              <h2 className="min-w-0 flex-1 truncate text-[15px] font-semibold tracking-[-0.015em] text-[#181925]">
                All comments
              </h2>

              <button
                type="button"
                onClick={onClose}
                className="ml-2 flex h-7 w-7 items-center justify-center rounded-[7px] text-[#777] transition hover:bg-[#F6F6F8] hover:text-[#181925]"
                aria-label="Close comments"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex h-[44px] shrink-0 items-center gap-1.5 border-b border-[#F3F3F4] px-3 text-[12px] font-medium text-[#8A8A93]">
              <span>Comment on</span>

              <span className="inline-flex min-w-0 max-w-[210px] items-center gap-1 rounded-[7px] border border-[#E6E6EA] bg-white px-2 py-1 text-[12px] font-medium text-[#181925]">
                <ContactLogo name={leadTitle} website={lead.website} />
                <span className="truncate">{leadTitle}</span>
              </span>
            </div>

            <div className="hide-scrollbar min-h-0 flex-1 overflow-y-auto py-4">
              {visibleComments.length > 0 ? (
                <div className="space-y-4">
                  {visibleComments.map((comment, index) => (
                    <CommentItem
                      key={comment.id}
                      comment={comment}
                      showReplyDivider={index === 1}
                    />
                  ))}
                </div>
              ) : (
                <div className="flex h-full min-h-[240px] flex-col items-center justify-center px-7 text-center">
                  <div className="flex h-9 w-9 items-center justify-center rounded-[10px] border border-dashed border-[#DADAE0] text-[#A8A8B0]">
                    <span className="text-[19px] leading-none">□</span>
                  </div>

                  <p className="mt-3 text-[13px] font-semibold text-[#555]">
                    No comments yet
                  </p>

                  <p className="mt-1 text-[12px] font-medium leading-5 text-[#999]">
                    Add a note about this lead, situation, reply, risk, or next
                    step.
                  </p>
                </div>
              )}
            </div>

            <div className="shrink-0 border-t border-[#ECECEF] bg-white px-3 pb-3 pt-3">
              <div
                ref={composerRef}
                className="group relative rounded-[18px] border border-[#EEEEEE] bg-white px-3 py-3 transition-all duration-200 hover:shadow-[0_0_0_1px_rgba(0,0,0,0.06),0_18px_58px_rgba(0,0,0,0.11)] focus-within:border-[#C6C7C1] focus-within:shadow-[0_0_0_1px_rgba(0,0,0,0.12),0_22px_80px_rgba(0,0,0,0.14)]"
              >
                <AnimatePresence>
                  {emojiOpen ? (
                    <motion.div
                      initial={{ opacity: 0, y: 8, scale: 0.98 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: 8, scale: 0.98 }}
                      transition={{ duration: 0.12 }}
                      className="absolute bottom-[54px] left-2 z-[120] grid w-[232px] grid-cols-6 gap-1 rounded-[14px] border border-[#E8E8E8] bg-white p-2 shadow-[0_18px_50px_rgba(24,25,37,0.14)]"
                    >
                      {EMOJI_OPTIONS.map((emoji) => (
                        <button
                          key={emoji}
                          type="button"
                          onClick={() => handlePickEmoji(emoji)}
                          className="flex h-8 w-8 items-center justify-center rounded-[8px] text-[18px] hover:bg-[#F6F6F8]"
                        >
                          {emoji}
                        </button>
                      ))}
                    </motion.div>
                  ) : null}
                </AnimatePresence>

                <AnimatePresence>
                  {mentionOpen ? (
                    <motion.div
                      initial={{ opacity: 0, y: 8, scale: 0.98 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: 8, scale: 0.98 }}
                      transition={{ duration: 0.12 }}
                      className="absolute bottom-[54px] left-10 z-[120] max-h-[220px] w-[260px] overflow-hidden rounded-[14px] border border-[#E8E8E8] bg-white py-1.5 shadow-[0_18px_50px_rgba(24,25,37,0.14)]"
                    >
                      <div className="px-3 pb-1.5 pt-1 text-[12px] font-semibold text-[#777]">
                        Mention teammate
                      </div>

                      <div className="hide-scrollbar max-h-[180px] overflow-y-auto">
                        {allTeamMembers.length > 0 ? (
                          allTeamMembers.map((member) => (
                            <button
                              key={`${member.id}-${member.email || member.name}`}
                              type="button"
                              onClick={() => handlePickMention(member)}
                              className="flex h-[42px] w-full items-center gap-2.5 px-3 text-left hover:bg-[#F7F7F7]"
                            >
                              <TeamMemberAvatar member={member} />

                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-[13px] font-semibold text-[#181925]">
                                  {member.name}
                                </span>
                                {member.email ? (
                                  <span className="block truncate text-[11px] font-medium text-[#999]">
                                    {member.email}
                                  </span>
                                ) : null}
                              </span>
                            </button>
                          ))
                        ) : (
                          <div className="px-3 py-4 text-[12px] font-medium leading-5 text-[#999]">
                            No team members found yet.
                          </div>
                        )}
                      </div>
                    </motion.div>
                  ) : null}
                </AnimatePresence>

                <textarea
                  ref={textareaRef}
                  value={commentText}
                  onChange={(event) => setCommentText(event.target.value)}
                  onKeyDown={(event) => {
                    if (
                      (event.metaKey || event.ctrlKey) &&
                      event.key === "Enter"
                    ) {
                      event.preventDefault();

                      if (canSend) void handleAddComment();
                    }
                  }}
                  rows={3}
                  placeholder="Say something about this lead..."
                  className="min-h-[86px] w-full resize-none whitespace-pre-wrap bg-transparent text-[14px] leading-5 text-[#181925] outline-none placeholder:text-[#999]"
                />

                <div className="mt-2 flex items-center justify-between gap-3 pt-2">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setEmojiOpen((open) => !open);
                        setMentionOpen(false);
                      }}
                      className={[
                        "flex h-7 w-7 items-center justify-center rounded-full transition",
                        emojiOpen
                          ? "bg-[#F6F6F8] text-[#181925]"
                          : "text-[#8A8A93] hover:bg-[#F6F6F8] hover:text-[#181925]",
                      ].join(" ")}
                      aria-label="Add emoji"
                    >
                      <Smile className="h-4 w-4" />
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setMentionOpen((open) => !open);
                        setEmojiOpen(false);
                      }}
                      className={[
                        "flex h-7 w-7 items-center justify-center rounded-full transition",
                        mentionOpen
                          ? "bg-[#F6F6F8] text-[#181925]"
                          : "text-[#8A8A93] hover:bg-[#F6F6F8] hover:text-[#181925]",
                      ].join(" ")}
                      aria-label="Mention someone"
                    >
                      <AtSign className="h-4 w-4" />
                    </button>
                  </div>

                  <button
                    type="button"
                    disabled={!canSend}
                    onClick={() => void handleAddComment()}
                    className="inline-flex shrink-0 items-center justify-center gap-2 rounded-full px-4 py-1.5 text-[14px] font-semibold transition-all duration-200 disabled:cursor-not-allowed disabled:opacity-40"
                    style={{
                      background: canSend ? "#8677FF" : "transparent",
                      color: canSend ? "#fff" : "#222",
                    }}
                  >
                    {sending ? (
                      <svg
                        className="h-4 w-4 animate-spin"
                        viewBox="0 0 24 24"
                        fill="none"
                      >
                        <circle
                          className="opacity-25"
                          cx="12"
                          cy="12"
                          r="10"
                          stroke="currentColor"
                          strokeWidth="3"
                        />
                        <path
                          className="opacity-75"
                          fill="currentColor"
                          d="M4 12a8 8 0 018-8v8z"
                        />
                      </svg>
                    ) : (
                      <SendHorizontal className="h-4 w-4" strokeWidth={2.2} />
                    )}

                    {sending ? "Replying..." : "Reply"}
                  </button>
                </div>
              </div>
            </div>
          </motion.aside>
        </>
      ) : null}
    </AnimatePresence>
  );
}