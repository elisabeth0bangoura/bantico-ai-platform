"use client";

import React, { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  addDoc,
  arrayUnion,
  collection,
  doc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  type DocumentData,
} from "firebase/firestore";
import { Check, List, LoaderCircle, Plus, Search, X } from "lucide-react";

import { db } from "@/lib/firebaseClient";

export type RelationshipForList = {
  id: string;
  redditUsername: string;
  displayName?: string;
  fullName?: string;
  email?: string;
  company?: string;
  website?: string;
  role?: string;
  location?: string;
  need?: string;
  source?: string;
  stage?: string;
  avatarUrl?: string;
  zernioConversationId?: string;
  zernioAccountId?: string;
  lastActivityAt?: number;
};

type ListRecord = {
  id: string;
  name: string;
  active?: boolean;
  archived?: boolean;
  deleted?: boolean;
  status?: string;
};

type AddRelationshipToListModalProps = {
  open: boolean;
  onClose: () => void;
  userId?: string | null;
  workspaceId?: string | null;
  lead: RelationshipForList | null;
  onAdded?: (listName: string) => void;
};

function readString(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeStatus(value: unknown) {
  return readString(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function isActiveList(list: ListRecord) {
  const status = normalizeStatus(list.status);

  return (
    list.active !== false &&
    list.archived !== true &&
    list.deleted !== true &&
    status !== "archived" &&
    status !== "deleted"
  );
}

function getListName(data: DocumentData, fallback: string) {
  return (
    readString(data.name) ||
    readString(data.title) ||
    readString(data.listName) ||
    fallback
  );
}

function resolveWorkspaceId(explicitWorkspaceId?: string | null, userId?: string | null) {
  if (explicitWorkspaceId?.trim()) return explicitWorkspaceId.trim();
  if (typeof window === "undefined") return userId?.trim() || "";

  const searchParams = new URLSearchParams(window.location.search);
  const fromUrl =
    searchParams.get("workspaceId") ||
    searchParams.get("businessId") ||
    searchParams.get("ownerUidForReads") ||
    searchParams.get("ownerUid");

  if (fromUrl?.trim()) return fromUrl.trim();

  const fromStorage =
    window.localStorage.getItem("workspaceId") ||
    window.localStorage.getItem("bantico:workspaceId") ||
    window.localStorage.getItem("businessId") ||
    window.localStorage.getItem("ownerUidForReads") ||
    window.localStorage.getItem("ownerUid");

  return fromStorage?.trim() || userId?.trim() || "";
}

function stableRelationshipId(lead: RelationshipForList) {
  const username = lead.redditUsername
    .replace(/^u\//i, "")
    .trim()
    .toLowerCase();

  const input = username || lead.id;
  let hash = 2166136261;

  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }

  const slug = input.replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
  return `reddit_${slug || "relationship"}_${(hash >>> 0).toString(36)}`;
}

function getInitialStage(lead: RelationshipForList) {
  const saved = readString(lead.stage);
  if (saved) return saved;
  return "Replied";
}

export default function AddRelationshipToListModal({
  open,
  onClose,
  userId,
  workspaceId,
  lead,
  onAdded,
}: AddRelationshipToListModalProps) {
  const [lists, setLists] = useState<ListRecord[]>([]);
  const [selectedListId, setSelectedListId] = useState("");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [creatingList, setCreatingList] = useState(false);
  const [newListName, setNewListName] = useState("");
  const [mounted, setMounted] = useState(false);

  const resolvedWorkspaceId = useMemo(
    () => resolveWorkspaceId(workspaceId, userId),
    [workspaceId, userId, open],
  );

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!open) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !saving) onClose();
    };

    window.addEventListener("keydown", handleKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, onClose, saving]);

  useEffect(() => {
    if (!open) return;

    setSelectedListId("");
    setQuery("");
    setError("");
    setCreatingList(false);
    setNewListName("");
  }, [open, lead?.id]);

  useEffect(() => {
    if (!open || !resolvedWorkspaceId) {
      setLists([]);
      return;
    }

    setLoading(true);
    setError("");

    const listsReference = collection(
      db,
      "businesses",
      resolvedWorkspaceId,
      "Lists",
    );

    return onSnapshot(
      listsReference,
      (snapshot) => {
        const nextLists = snapshot.docs
          .map((listSnapshot) => {
            const data = listSnapshot.data();
            return {
              id: listSnapshot.id,
              name: getListName(data, "Untitled list"),
              active: data.active,
              archived: data.archived,
              deleted: data.deleted,
              status: readString(data.status),
            } satisfies ListRecord;
          })
          .filter(isActiveList)
          .sort((first, second) => first.name.localeCompare(second.name));

        setLists(nextLists);
        setLoading(false);
      },
      (snapshotError) => {
        console.error("Lists could not be loaded", snapshotError);
        setError("Lists could not be loaded.");
        setLoading(false);
      },
    );
  }, [open, resolvedWorkspaceId]);

  const visibleLists = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    if (!normalizedQuery) return lists;

    return lists.filter((list) => list.name.toLowerCase().includes(normalizedQuery));
  }, [lists, query]);

  async function handleCreateList() {
    const name = newListName.trim();
    if (!name || !resolvedWorkspaceId || saving) return;

    setSaving(true);
    setError("");

    try {
      const createdList = await addDoc(
        collection(db, "businesses", resolvedWorkspaceId, "Lists"),
        {
          name,
          title: name,
          type: "relationships",
          view: "table",
          active: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
      );

      setSelectedListId(createdList.id);
      setCreatingList(false);
      setNewListName("");
    } catch (createError) {
      console.error("List could not be created", createError);
      setError("The list could not be created.");
    } finally {
      setSaving(false);
    }
  }

  async function handleAddToList() {
    if (
      !lead ||
      !userId ||
      !resolvedWorkspaceId ||
      !selectedListId ||
      saving
    ) {
      return;
    }

    const selectedList = lists.find((list) => list.id === selectedListId);
    if (!selectedList) return;

    setSaving(true);
    setError("");

    try {
      const relationshipId = stableRelationshipId(lead);
      const relationshipData = {
        redditUsername: lead.redditUsername.replace(/^u\//i, "").trim(),
        displayName: lead.displayName || `u/${lead.redditUsername}`,
        fullName: lead.fullName || null,
        email: lead.email || null,
        company: lead.company || null,
        website: lead.website || null,
        role: lead.role || null,
        location: lead.location || null,
        need: lead.need || null,
        source: lead.source || "Reddit",
        stage: getInitialStage(lead),
        avatarUrl: lead.avatarUrl || null,
        conversationId: lead.id,
        zernioConversationId: lead.zernioConversationId || null,
        zernioAccountId: lead.zernioAccountId || null,
        lastActivityAt: lead.lastActivityAt || null,
        listIds: arrayUnion(selectedListId),
        updatedAt: serverTimestamp(),
      };

      await Promise.all([
        setDoc(
          doc(
            db,
            "businesses",
            resolvedWorkspaceId,
            "Relationships",
            relationshipId,
          ),
          relationshipData,
          { merge: true },
        ),
        setDoc(
          doc(
            db,
            "businesses",
            resolvedWorkspaceId,
            "Lists",
            selectedListId,
            "Relationships",
            relationshipId,
          ),
          {
            ...relationshipData,
            relationshipId,
            listId: selectedListId,
            addedAt: serverTimestamp(),
          },
          { merge: true },
        ),
        setDoc(
          doc(db, "businesses", resolvedWorkspaceId, "Lists", selectedListId),
          {
            relationshipIds: arrayUnion(relationshipId),
            updatedAt: serverTimestamp(),
          },
          { merge: true },
        ),
        setDoc(
          doc(db, "users", userId, "redditChats", lead.id),
          {
            isRelationship: true,
            relationshipId,
            relationshipListIds: arrayUnion(selectedListId),
            relationshipAddedAt: serverTimestamp(),
          },
          { merge: true },
        ),
      ]);

      onAdded?.(selectedList.name);
      onClose();
    } catch (saveError) {
      console.error("Relationship could not be added to the list", saveError);
      setError("The relationship could not be added to this list.");
    } finally {
      setSaving(false);
    }
  }

  if (!mounted || !open) return null;

  const username = lead?.redditUsername
    ? `u/${lead.redditUsername.replace(/^u\//i, "")}`
    : "No relationship selected";

  return createPortal(
    <div className="fixed inset-0 z-[1000000] flex items-center justify-center bg-white/20 px-4 backdrop-blur-[2px]">
      <button
        type="button"
        aria-label="Close add relationship modal"
        className="absolute inset-0 cursor-default"
        onClick={() => {
          if (!saving) onClose();
        }}
      />

      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-relationship-to-list-title"
        className="relative z-10 flex w-full max-w-[416px] flex-col overflow-hidden rounded-[12px] border border-[#dedfe2] bg-white text-[#303236] shadow-[0_1px_30px_rgba(7,21,9,0.1)]"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="flex min-h-[68px] items-start justify-between border-b border-[#ececef] px-[16px] py-[14px]">
          <div className="min-w-0">
            <h2
              id="add-relationship-to-list-title"
              className="text-[14px] font-[650] tracking-[-0.01em] text-[#292b2f]"
            >
              Add relationship to a list
            </h2>
            <p className="mt-[3px] truncate text-[11.5px] text-[#7f8287]">
              {username}
            </p>
          </div>

          <button
            type="button"
            aria-label="Close"
            disabled={saving}
            onClick={onClose}
            className="flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-[7px] text-[#777a80] hover:bg-black/[0.045] disabled:opacity-40"
          >
            <X className="h-[15px] w-[15px]" strokeWidth={1.8} />
          </button>
        </header>

        <div className="px-[14px] pb-[14px] pt-[14px]">
          <div className="flex h-[36px] items-center gap-[8px] rounded-[8px] border border-[#dedfe2] bg-white px-[10px] shadow-[0_1px_2px_rgba(16,17,18,0.02)] focus-within:border-[#aebfe9]">
            <Search className="h-[14px] w-[14px] shrink-0 text-[#96999e]" strokeWidth={1.8} />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search lists"
              className="min-w-0 flex-1 bg-transparent text-[12.5px] text-[#303236] outline-none placeholder:text-[#9da0a5]"
            />
          </div>

          <div className="mt-[10px] min-h-[196px] overflow-hidden rounded-[8px] border border-[#ececef] bg-white">
            {loading ? (
              <div className="flex min-h-[196px] flex-col items-center justify-center text-center">
                <LoaderCircle className="h-[18px] w-[18px] animate-spin text-[#8b8e93]" />
                <p className="mt-[8px] text-[12px] text-[#8a8d92]">Loading lists...</p>
              </div>
            ) : visibleLists.length ? (
              <div className="max-h-[242px] overflow-y-auto p-[5px]">
                {visibleLists.map((list) => {
                  const selected = list.id === selectedListId;

                  return (
                    <button
                      key={list.id}
                      type="button"
                      onClick={() => setSelectedListId(list.id)}
                      className={`flex h-[40px] w-full items-center gap-[9px] rounded-[7px] px-[9px] text-left transition ${
                        selected ? "bg-[#f4f2ff]" : "hover:bg-[#f7f7f8]"
                      }`}
                    >
                      <span className="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-[6px] bg-[#f0f1f2] text-[#74777c]">
                        <List className="h-[13px] w-[13px]" strokeWidth={1.8} />
                      </span>
                      <span className="min-w-0 flex-1 truncate text-[12.5px] font-[500] text-[#34363a]">
                        {list.name}
                      </span>
                      <span
                        className={`flex h-[17px] w-[17px] shrink-0 items-center justify-center rounded-full border ${
                          selected
                            ? "border-[#8677ff] bg-[#8677ff] text-white"
                            : "border-[#d7d8dc] text-transparent"
                        }`}
                      >
                        <Check className="h-[10px] w-[10px]" strokeWidth={2.5} />
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="flex min-h-[196px] flex-col items-center justify-center px-[28px] text-center">
                <List className="h-[20px] w-[20px] text-[#9b9ea3]" strokeWidth={1.6} />
                <p className="mt-[9px] text-[12.5px] font-[600] text-[#46494e]">
                  {query.trim() ? "No matching lists" : "No lists yet"}
                </p>
                <p className="mt-[4px] text-[11.5px] leading-[17px] text-[#8f9297]">
                  {query.trim()
                    ? "Try another search or create a new list."
                    : "Create a list to organize this relationship."}
                </p>
              </div>
            )}
          </div>

          {creatingList ? (
            <div className="mt-[10px] rounded-[8px] border border-[#dedfe2] bg-[#fafafa] p-[9px]">
              <input
                autoFocus
                value={newListName}
                onChange={(event) => setNewListName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") void handleCreateList();
                  if (event.key === "Escape") {
                    setCreatingList(false);
                    setNewListName("");
                  }
                }}
                placeholder="List name"
                className="h-[34px] w-full rounded-[7px] border border-[#dedfe2] bg-white px-[9px] text-[12.5px] text-[#303236] outline-none placeholder:text-[#9da0a5] focus:border-[#aebfe9]"
              />
              <div className="mt-[7px] flex justify-end gap-[6px]">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => {
                    setCreatingList(false);
                    setNewListName("");
                  }}
                  className="h-[30px] rounded-[7px] px-[9px] text-[12px] font-[500] text-[#686b70] hover:bg-black/[0.04]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={!newListName.trim() || saving}
                  onClick={() => void handleCreateList()}
                  className="inline-flex h-[30px] items-center gap-[6px] rounded-[7px] bg-[#8677ff] px-[10px] text-[12px] font-[600] text-white hover:bg-[#7969f2] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {saving ? <LoaderCircle className="h-[12px] w-[12px] animate-spin" /> : null}
                  Create list
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setCreatingList(true)}
              className="mt-[10px] inline-flex h-[34px] w-full items-center justify-center gap-[7px] rounded-[8px] border border-dashed border-[#d8d9dd] bg-white text-[12px] font-[550] text-[#505358] hover:bg-[#fafafa]"
            >
              <Plus className="h-[14px] w-[14px]" strokeWidth={1.8} />
              Create new list
            </button>
          )}

          {error ? (
            <p className="mt-[9px] text-[11.5px] font-[500] text-[#ad4d4d]">{error}</p>
          ) : null}
        </div>

        <footer className="flex h-[58px] shrink-0 items-center justify-end gap-[8px] border-t border-[#ececef] px-[14px]">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="h-[32px] rounded-[7px] px-[10px] text-[12.5px] font-[500] text-[#5f6267] hover:bg-black/[0.04] disabled:opacity-40"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!selectedListId || !lead || !userId || saving}
            onClick={() => void handleAddToList()}
            className="inline-flex h-[32px] items-center gap-[7px] rounded-[7px] bg-[#8677ff] px-[12px] text-[12.5px] font-[600] text-white hover:bg-[#7969f2] disabled:cursor-not-allowed disabled:bg-[#d8d8dc] disabled:text-white"
          >
            {saving ? <LoaderCircle className="h-[13px] w-[13px] animate-spin" /> : null}
            Add to list
          </button>
        </footer>
      </section>
    </div>,
    document.body,
  );
}
