"use client";

import {
  type FormEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AnimatePresence, motion } from "framer-motion";
import { createPortal } from "react-dom";
import {
  addDoc,
  collection,
  doc,
  increment,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  type DocumentData,
  type QueryDocumentSnapshot,
} from "firebase/firestore";
import {
  Check,
  List,
  LoaderCircle,
  Plus,
  Search,
  X,
} from "lucide-react";

import { db } from "@/lib/firebaseClient";

export type LeadListItem = {
  id: string;
  redditUsername: string;
  displayName: string;
  fullName?: string;
  email?: string;
  company?: string;
  website?: string;
  role?: string;
  location?: string;
  need?: string;
  source?: string;
  stage: string;
  avatarUrl?: string;
  zernioConversationId?: string;
  zernioAccountId?: string;
  lastActivityAt: number;
};

type LeadList = {
  id: string;
  name: string;
  leadCount: number;
};

type AddToListModalProps = {
  open: boolean;
  onClose: () => void;
  userId: string | null;
  lead: LeadListItem | null;
  onAdded?: (listName: string) => void;
};

function readString(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function mapListDocument(
  snapshot: QueryDocumentSnapshot<DocumentData>,
): LeadList {
  const data = snapshot.data();
  const rawCount = data.leadCount ?? data.itemCount ?? data.count;

  return {
    id: snapshot.id,
    name: readString(data.name) || "Untitled list",
    leadCount:
      typeof rawCount === "number" && Number.isFinite(rawCount)
        ? Math.max(0, rawCount)
        : 0,
  };
}

export default function AddToListModal({
  open,
  onClose,
  userId,
  lead,
  onAdded,
}: AddToListModalProps) {
  const createInputRef = useRef<HTMLInputElement | null>(null);
  const [lists, setLists] = useState<LeadList[]>([]);
  const [selectedListId, setSelectedListId] = useState("");
  const [searchText, setSearchText] = useState("");
  const [creatingList, setCreatingList] = useState(false);
  const [newListName, setNewListName] = useState("");
  const [loadingLists, setLoadingLists] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!open) {
      return;
    }

    setSelectedListId("");
    setSearchText("");
    setCreatingList(false);
    setNewListName("");
    setSaving(false);
    setErrorMessage("");
  }, [lead?.id, open]);

  useEffect(() => {
    if (!open) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !saving) {
        onClose();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose, open, saving]);

  useEffect(() => {
    if (!open || !userId) {
      setLists([]);
      setLoadingLists(false);
      return;
    }

    setLoadingLists(true);
    setErrorMessage("");

    const listsReference = collection(db, "users", userId, "lists");

    return onSnapshot(
      listsReference,
      (snapshot) => {
        const nextLists = snapshot.docs
          .map(mapListDocument)
          .sort((first, second) => first.name.localeCompare(second.name));

        setLists(nextLists);
        setLoadingLists(false);
      },
      (error) => {
        setLoadingLists(false);
        setErrorMessage(error.message || "Your lists could not be loaded.");
      },
    );
  }, [open, userId]);

  useEffect(() => {
    if (!creatingList) {
      return;
    }

    const frame = window.requestAnimationFrame(() => {
      createInputRef.current?.focus();
    });

    return () => window.cancelAnimationFrame(frame);
  }, [creatingList]);

  const filteredLists = useMemo(() => {
    const query = searchText.trim().toLowerCase();

    if (!query) {
      return lists;
    }

    return lists.filter((list) => list.name.toLowerCase().includes(query));
  }, [lists, searchText]);

  const selectedList = useMemo(
    () => lists.find((list) => list.id === selectedListId),
    [lists, selectedListId],
  );

  const createList = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const cleanedName = newListName.trim();

    if (!userId || !cleanedName || saving) {
      return;
    }

    setSaving(true);
    setErrorMessage("");

    try {
      const listReference = await addDoc(
        collection(db, "users", userId, "lists"),
        {
          name: cleanedName,
          leadCount: 0,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
      );

      setSelectedListId(listReference.id);
      setCreatingList(false);
      setNewListName("");
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "The list could not be created.",
      );
    } finally {
      setSaving(false);
    }
  };

  const addLeadToList = async () => {
    if (!userId || !lead || !selectedList || saving) {
      return;
    }

    setSaving(true);
    setErrorMessage("");

    try {
      const listReference = doc(db, "users", userId, "lists", selectedList.id);
      const leadReference = doc(
        db,
        "users",
        userId,
        "lists",
        selectedList.id,
        "leads",
        lead.id,
      );

      await runTransaction(db, async (transaction) => {
        const existingLead = await transaction.get(leadReference);

        transaction.set(
          leadReference,
          {
            ...lead,
            addedAt: existingLead.exists()
              ? existingLead.data().addedAt || serverTimestamp()
              : serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
          { merge: true },
        );

        if (!existingLead.exists()) {
          transaction.update(listReference, {
            leadCount: increment(1),
            updatedAt: serverTimestamp(),
          });
        } else {
          transaction.update(listReference, {
            updatedAt: serverTimestamp(),
          });
        }
      });

      onAdded?.(selectedList.name);
      onClose();
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "The lead could not be added to this list.",
      );
    } finally {
      setSaving(false);
    }
  };

  if (!mounted) {
    return null;
  }

  return createPortal(
    <AnimatePresence>
      {open ? (
        <div className="fixed inset-0 z-[1000000] flex items-center justify-center px-4 py-8">
          <motion.button
            type="button"
            aria-label="Close add to list dialog"
            onClick={saving ? undefined : onClose}
            className="absolute inset-0 bg-white/20 backdrop-blur-[3px]"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
          />

          <motion.section
            role="dialog"
            aria-modal="true"
            aria-labelledby="add-to-list-title"
            className="relative z-10 flex max-h-[min(680px,90dvh)] w-full max-w-[470px] flex-col overflow-hidden rounded-[14px] border border-[#e2e3e5] bg-white shadow-[0_4px_50px_rgba(15,23,42,0.18)]"
            initial={{ opacity: 0, y: 12, scale: 0.985 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.99 }}
            transition={{ duration: 0.18, ease: "easeOut" }}
          >
            <header className="flex shrink-0 items-start justify-between border-b border-[#ececee] px-5 py-4">
              <div className="min-w-0 pr-4">
                <h2
                  id="add-to-list-title"
                  className="text-[15px] font-[650] tracking-[-0.01em] text-[#27292d]"
                >
                  Add lead to a list
                </h2>
                <p className="mt-1 truncate text-[12px] text-[#85888d]">
                  {lead?.displayName || "Selected lead"}
                </p>
              </div>

              <button
                type="button"
                aria-label="Close dialog"
                onClick={onClose}
                disabled={saving}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] text-[#777a80] transition hover:bg-[#f5f5f6] hover:text-[#33353a] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <X className="h-4 w-4" />
              </button>
            </header>

            <div className="flex min-h-0 flex-1 flex-col p-4">
              <label className="relative block shrink-0">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-[14px] w-[14px] -translate-y-1/2 text-[#96999e]" />
                <input
                  value={searchText}
                  onChange={(event) => setSearchText(event.target.value)}
                  placeholder="Search lists"
                  className="h-[38px] w-full rounded-[9px] border border-[#e2e3e5] bg-white pl-9 pr-3 text-[13px] text-[#33353a] outline-none transition placeholder:text-[#a0a3a8] focus:border-[#bbbfc5] focus:ring-2 focus:ring-black/[0.035]"
                />
              </label>

              <div className="mt-3 min-h-[220px] flex-1 overflow-y-auto rounded-[10px] border border-[#ececee] [scrollbar-width:thin]">
                {loadingLists ? (
                  <div className="flex min-h-[220px] items-center justify-center">
                    <LoaderCircle className="h-5 w-5 animate-spin text-[#7f8287]" />
                  </div>
                ) : filteredLists.length > 0 ? (
                  <div className="divide-y divide-[#f0f0f1]">
                    {filteredLists.map((list) => {
                      const selected = selectedListId === list.id;

                      return (
                        <button
                          key={list.id}
                          type="button"
                          onClick={() => setSelectedListId(list.id)}
                          className={`flex min-h-[58px] w-full items-center gap-3 px-3.5 text-left transition ${
                            selected ? "bg-[#f7f7fb]" : "bg-white hover:bg-[#fafafa]"
                          }`}
                        >
                          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[9px] bg-[#f2f3f4] text-[#686b70]">
                            <List className="h-[15px] w-[15px]" strokeWidth={1.8} />
                          </span>

                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[13px] font-[550] text-[#303236]">
                              {list.name}
                            </span>
                            <span className="mt-0.5 block text-[11px] text-[#96999e]">
                              {list.leadCount} {list.leadCount === 1 ? "lead" : "leads"}
                            </span>
                          </span>

                          <span
                            className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition ${
                              selected
                                ? "border-[#6f63e7] bg-[#7769ee] text-white"
                                : "border-[#d5d7da] bg-white text-transparent"
                            }`}
                          >
                            <Check className="h-3 w-3" strokeWidth={2.4} />
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="flex min-h-[220px] items-center justify-center px-6 text-center">
                    <div>
                      <List className="mx-auto h-6 w-6 text-[#a5a8ad]" strokeWidth={1.5} />
                      <p className="mt-2 text-[13px] font-[550] text-[#46494e]">
                        {lists.length === 0 ? "No lists yet" : "No matching lists"}
                      </p>
                      <p className="mt-1 text-[11.5px] leading-[17px] text-[#92959a]">
                        {lists.length === 0
                          ? "Create a list to organize this lead."
                          : "Try a different search term."}
                      </p>
                    </div>
                  </div>
                )}
              </div>

              {creatingList ? (
                <form
                  onSubmit={createList}
                  className="mt-3 rounded-[10px] border border-[#dedfe2] bg-[#fafafa] p-3"
                >
                  <label className="text-[11.5px] font-[550] text-[#55585d]">
                    New list name
                  </label>
                  <div className="mt-2 flex gap-2">
                    <input
                      ref={createInputRef}
                      value={newListName}
                      onChange={(event) => setNewListName(event.target.value)}
                      placeholder="e.g. Interested founders"
                      maxLength={80}
                      disabled={saving}
                      className="h-[36px] min-w-0 flex-1 rounded-[8px] border border-[#dfe0e2] bg-white px-3 text-[12.5px] text-[#33353a] outline-none placeholder:text-[#a0a3a8] focus:border-[#b9bcc2]"
                    />
                    <button
                      type="submit"
                      disabled={!newListName.trim() || saving}
                      className="inline-flex h-[36px] items-center justify-center rounded-[8px] bg-[#2f3135] px-3 text-[12px] font-[550] text-white transition hover:bg-[#1f2023] disabled:cursor-not-allowed disabled:bg-[#d7d8da]"
                    >
                      {saving ? <LoaderCircle className="h-4 w-4 animate-spin" /> : "Create"}
                    </button>
                  </div>
                </form>
              ) : (
                <button
                  type="button"
                  onClick={() => setCreatingList(true)}
                  className="mt-3 inline-flex h-[36px] w-full items-center justify-center gap-2 rounded-[9px] border border-dashed border-[#d6d8db] text-[12.5px] font-[550] text-[#55585d] transition hover:border-[#bfc2c6] hover:bg-[#fafafa]"
                >
                  <Plus className="h-4 w-4" />
                  Create new list
                </button>
              )}

              {errorMessage ? (
                <p className="mt-2 rounded-[8px] bg-[#fff5f5] px-3 py-2 text-[11.5px] leading-[16px] text-[#a14e4e]">
                  {errorMessage}
                </p>
              ) : null}
            </div>

            <footer className="flex shrink-0 items-center justify-end gap-2 border-t border-[#ececee] px-4 py-3">
              <button
                type="button"
                onClick={onClose}
                disabled={saving}
                className="inline-flex h-[36px] items-center justify-center rounded-[8px] px-3.5 text-[12.5px] font-[550] text-[#66696e] transition hover:bg-[#f5f5f6] disabled:cursor-not-allowed disabled:opacity-40"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void addLeadToList()}
                disabled={!selectedList || !lead || !userId || saving}
                className="inline-flex h-[36px] min-w-[102px] items-center justify-center rounded-[8px] bg-[#2f3135] px-3.5 text-[12.5px] font-[550] text-white transition hover:bg-[#1f2023] disabled:cursor-not-allowed disabled:bg-[#d7d8da]"
              >
                {saving ? <LoaderCircle className="h-4 w-4 animate-spin" /> : "Add to list"}
              </button>
            </footer>
          </motion.section>
        </div>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}