"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { getAuth, onAuthStateChanged, type User } from "firebase/auth";
import { getFirestore, doc, setDoc, serverTimestamp } from "firebase/firestore";
import { ChevronDown, Plus, X, Check } from "lucide-react";
import { app } from "../../../lib/firebaseClient";

type OfferingType =
  | "SaaS"
  | "AI Tool"
  | "Mobile App"
  | "Web App"
  | "Desktop App"
  | "Browser Extension"
  | "API"
  | "E-commerce"
  | "Marketplace"
  | "Agency"
  | "Consulting"
  | "Coaching"
  | "Service"
  | "Course"
  | "Community"
  | "Other";

type DraftImage = {
  id: string;
  file: File;
  preview: string;
};

const MAX_IMAGES = 5;
const MAX_DESCRIPTION = 500;
const MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024;

const OFFERING_TYPE_OPTIONS: OfferingType[] = [
  "SaaS",
  "AI Tool",
  "Mobile App",
  "Web App",
  "Desktop App",
  "Browser Extension",
  "API",
  "E-commerce",
  "Marketplace",
  "Agency",
  "Consulting",
  "Coaching",
  "Service",
  "Course",
  "Community",
  "Other",
];

function createEmptyDraft() {
  return {
    name: "",
    type: "SaaS" as OfferingType,
    description: "",
    url: "",
    images: [] as DraftImage[],
  };
}

function slugify(input: string) {
  return input
    .toLowerCase()
    .trim()
    .replace(/&/g, " and ")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function normalizeUrl(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return "";

  const withProtocol = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;

  try {
    const url = new URL(withProtocol);
    return url.toString();
  } catch {
    return trimmed;
  }
}

function isValidUrl(value: string) {
  if (!value.trim()) return true;

  try {
    new URL(normalizeUrl(value));
    return true;
  } catch {
    return false;
  }
}

function isImageFileOk(file: File) {
  return ["image/png", "image/jpeg", "image/jpg", "image/webp"].includes(
    file.type
  );
}

export default function ProductOfferingPage() {
  const router = useRouter();

  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const previewUrlsRef = useRef<string[]>([]);
  const typeMenuRef = useRef<HTMLDivElement | null>(null);

  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [draft, setDraft] = useState(createEmptyDraft);
  const [typeMenuOpen, setTypeMenuOpen] = useState(false);

  useEffect(() => {
    const auth = getAuth(app);

    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u);
      setAuthReady(true);

      if (!u) {
        router.replace("/signup");
      }
    });

    return () => unsub();
  }, [router]);

  useEffect(() => {
    return () => {
      previewUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
      previewUrlsRef.current = [];
    };
  }, []);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (
        typeMenuRef.current &&
        !typeMenuRef.current.contains(event.target as Node)
      ) {
        setTypeMenuOpen(false);
      }
    }

    if (typeMenuOpen) {
      document.addEventListener("mousedown", handleClickOutside);
    }

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [typeMenuOpen]);

  const descriptionCount = draft.description.length;

  function clearDraft() {
    draft.images.forEach((img) => {
      URL.revokeObjectURL(img.preview);
    });

    previewUrlsRef.current = [];

    setDraft(createEmptyDraft());

    if (imageInputRef.current) {
      imageInputRef.current.value = "";
    }
  }

  function removeDraftImage(id: string) {
    setDraft((prev) => {
      const target = prev.images.find((img) => img.id === id);

      if (target) {
        URL.revokeObjectURL(target.preview);
        previewUrlsRef.current = previewUrlsRef.current.filter(
          (url) => url !== target.preview
        );
      }

      return {
        ...prev,
        images: prev.images.filter((img) => img.id !== id),
      };
    });
  }

  function handleImagesChange(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    if (!files.length) return;

    const validFiles = files.filter((file) => {
      if (!isImageFileOk(file)) {
        setError("Please upload JPG, PNG, or WebP images only.");
        return false;
      }

      if (file.size > MAX_IMAGE_SIZE_BYTES) {
        setError("One image is too large. Please upload images under 5MB.");
        return false;
      }

      return true;
    });

    const remainingSlots = MAX_IMAGES - draft.images.length;

    if (remainingSlots <= 0) {
      e.target.value = "";
      return;
    }

    const nextImages = validFiles.slice(0, remainingSlots).map((file) => {
      const preview = URL.createObjectURL(file);
      previewUrlsRef.current.push(preview);

      return {
        id: `${file.name}-${file.lastModified}-${Math.random()
          .toString(36)
          .slice(2)}`,
        file,
        preview,
      };
    });

    if (nextImages.length > 0) {
      setError(null);

      setDraft((prev) => ({
        ...prev,
        images: [...prev.images, ...nextImages],
      }));
    }

    e.target.value = "";
  }

  function buildOfferingFromDraft() {
    const name = draft.name.trim();
    const description = draft.description.trim();
    const url = draft.url.trim();
    const normalizedOfferingUrl = normalizeUrl(url);

    if (!name) {
      setError("Please enter your product, service, or offer name.");
      return null;
    }

    if (url && !isValidUrl(url)) {
      setError("Please enter a valid website URL.");
      return null;
    }

    return {
      name,
      type: draft.type,
      description,
      url: normalizedOfferingUrl,
      imageCount: draft.images.length,
      imageNames: draft.images.map((img) => img.file.name),
      images: draft.images.map((img) => ({
        id: img.id,
        name: img.file.name,
        size: img.file.size,
        type: img.file.type,
        lastModified: img.file.lastModified,
      })),
    };
  }

  async function onContinue() {
    if (!user) return;

    setError(null);

    const productOffering = buildOfferingFromDraft();
    if (!productOffering) return;

    setSaving(true);

    try {
      const db = getFirestore(app);

      const ownerUid = user.uid;
      const projectId =
        slugify(productOffering.name) || `project-${Date.now()}`;

      await Promise.all([
        setDoc(
          doc(db, "businesses", ownerUid),
          {
            ownerUid,
            email: user.email ?? null,
            currentProjectId: projectId,
            onboarding: {
              step: "offering",
              currentProjectId: projectId,
              completedAt: serverTimestamp(),
            },
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ),

        setDoc(
          doc(db, "businesses", ownerUid, "Projects", projectId),
          {
            id: projectId,
            ownerUid,
            name: productOffering.name,
            type: productOffering.type,
            websiteUrl: productOffering.url || "",
            current: true,
            createdFromOnboarding: true,
            updatedAt: serverTimestamp(),
            createdAt: serverTimestamp(),
          },
          { merge: true }
        ),

        setDoc(
          doc(
            db,
            "businesses",
            ownerUid,
            "Projects",
            projectId,
            "ProductOffering",
            "current"
          ),
          {
            ...productOffering,
            ownerUid,
            projectId,
            userId: ownerUid,
            onboarding: {
              step: "offering",
              completedAt: serverTimestamp(),
            },
            updatedAt: serverTimestamp(),
            createdAt: serverTimestamp(),
          },
          { merge: true }
        ),
      ]);

      clearDraft();

      router.push(
        `/signup/add-your-competitors?projectId=${encodeURIComponent(projectId)}`
      );
    } catch (err) {
      console.error(err);
      setError("Couldn’t save your offering. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-white">
        <div className="h-6 w-6 animate-spin rounded-full border-2 border-zinc-200 border-t-zinc-500" />
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-white">
      {/* Top bar */}
      <div className="mx-auto flex w-full max-w-6xl items-center justify-between px-8 pt-8">
        <img src="/Bantico_logo.svg" className="h-7 w-7" alt="Bantico" />

        <div className="flex items-center gap-2">
          <span className="h-1.5 w-8 rounded-full bg-brand" />
          <span className="h-1.5 w-8 rounded-full bg-brand" />
          <span className="h-1.5 w-8 rounded-full bg-brand" />
          <span className="h-1.5 w-8 rounded-full bg-brand" />
          <span className="h-1.5 w-2 rounded-full bg-zinc-200" />
        </div>

        <div className="flex h-8 w-8 items-center justify-center rounded-full bg-zinc-200 text-xs font-semibold text-zinc-500">
          {user?.email?.[0]?.toUpperCase() ?? "E"}
        </div>
      </div>

      <div className="fixed inset-0 z-40 bg-black/10 backdrop-blur-xs" />

      {/* Main */}
      <main className="relative z-50 mx-auto flex w-full max-w-6xl flex-1 items-center justify-center px-6 py-8">
        <div className="w-full max-w-[540px] rounded-[24px] bg-white px-5 pb-5 pt-6 shadow-[0_4px_24px_rgba(0,0,0,0.08)]">
          <div className="text-center">
            <p className="mb-3 inline-flex rounded-full bg-[#F7F7F7] px-3 py-1 text-[12px] font-medium text-[#9a9a9a]">
              Offering
            </p>

            <h1 className="text-[17px] font-semibold tracking-[-0.2px] text-[#151515]">
              What are you selling?
            </h1>

            <p className="mx-auto mt-3 max-w-[320px] text-[13px] leading-[1.45] text-[#777]">
              Tell Bantico what your product or service is so we can personalize
              your campaigns, competitors, and recommendations.
            </p>
          </div>

          <div className="mt-5 rounded-[16px] border border-[#eeeeef] bg-white p-3">
            <div>
              <label className="mb-1.5 block text-[12px] font-medium text-[#3b3b3f]">
                Offering name *
              </label>

              <input
                type="text"
                value={draft.name}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, name: e.target.value }))
                }
                placeholder="e.g. Bantico"
                className="box-border h-10 w-full appearance-none rounded-[12px] border border-[#ececef] bg-white px-3 text-[13px] text-[#4a4a4a] outline-none placeholder:text-[#adadad] transition focus:border-brand focus:bg-[#F5F5F5]"
              />
            </div>

            <div className="mt-3">
              <label className="mb-1.5 block text-[12px] font-medium text-[#3b3b3f]">
                Type
              </label>

              <div ref={typeMenuRef} className="relative">
                <button
                  type="button"
                  onClick={() => setTypeMenuOpen((prev) => !prev)}
                  className="flex h-10 w-full items-center justify-between rounded-[12px] border border-[#ececef] bg-white px-3 text-[13px] text-[#4a4a4a] outline-none transition hover:bg-[#fafafa]"
                >
                  <span>{draft.type}</span>

                  <ChevronDown
                    size={16}
                    className={`text-[#9a9aa1] transition-transform ${
                      typeMenuOpen ? "rotate-180" : ""
                    }`}
                  />
                </button>

                {typeMenuOpen && (
                  <div className="absolute left-0 right-0 top-[calc(100%+8px)] z-50 overflow-hidden rounded-[16px] border border-[#ececef] bg-white shadow-[0_20px_50px_rgba(15,23,42,0.12),0_2px_10px_rgba(15,23,42,0.06)]">
                    <div className="max-h-[260px] overflow-y-auto py-1.5">
                      {OFFERING_TYPE_OPTIONS.map((option) => {
                        const isSelected = draft.type === option;

                        return (
                          <button
                            key={option}
                            type="button"
                            onClick={() => {
                              setDraft((prev) => ({ ...prev, type: option }));
                              setTypeMenuOpen(false);
                            }}
                            className="flex w-full items-center justify-between px-3 py-2.5 text-left text-[13px] text-[#3b3b3f] transition hover:bg-[#f7f7f8]"
                          >
                            <span>{option}</span>

                            {isSelected ? (
                              <Check size={15} className="text-[#171717]" />
                            ) : null}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="mt-3">
              <label className="mb-1.5 block text-[12px] font-medium text-[#3b3b3f]">
                Description
              </label>

              <textarea
                value={draft.description}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    description: e.target.value.slice(0, MAX_DESCRIPTION),
                  }))
                }
                placeholder="Briefly describe what you offer, who it is for, and what problem it solves."
                rows={4}
                className="w-full resize-none rounded-[12px] border border-[#ececef] bg-white px-3 py-3 text-[13px] text-[#4a4a4a] outline-none placeholder:text-[#adadad] transition focus:border-brand focus:bg-[#F5F5F5]"
              />

              <div className="mt-1 text-right text-[11px] text-[#9a9a9a]">
                {descriptionCount}/{MAX_DESCRIPTION}
              </div>
            </div>

            <div className="mt-3">
              <label className="mb-1.5 block text-[12px] font-medium text-[#3b3b3f]">
                Website URL
              </label>

              <input
                type="url"
                value={draft.url}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, url: e.target.value }))
                }
                placeholder="https://yourwebsite.com"
                className="box-border h-10 w-full appearance-none rounded-[12px] border border-[#ececef] bg-white px-3 text-[13px] text-[#4a4a4a] outline-none placeholder:text-[#adadad] transition focus:border-brand focus:bg-[#F5F5F5]"
              />
            </div>

            <div className="mt-3">
              <div className="mb-1.5 flex items-center justify-between">
                <label className="block text-[12px] font-medium text-[#3b3b3f]">
                  Screenshots or logo ({draft.images.length}/{MAX_IMAGES})
                </label>
              </div>

              <input
                ref={imageInputRef}
                type="file"
                accept="image/png,image/jpeg,image/jpg,image/webp"
                multiple
                onChange={handleImagesChange}
                className="hidden"
              />

              <button
                type="button"
                onClick={() => imageInputRef.current?.click()}
                className="flex h-[64px] w-[64px] items-center justify-center rounded-[14px] border border-dashed border-[#d8d8dc] bg-white text-[#8a8a8f] transition hover:border-brand hover:text-brand"
              >
                <Plus size={18} strokeWidth={2.2} />
              </button>

              {draft.images.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {draft.images.map((img) => (
                    <div
                      key={img.id}
                      className="inline-flex max-w-full items-center gap-2 rounded-full bg-[#F7F7F7] px-3 py-1.5 text-[11px] text-[#5c5c61]"
                    >
                      <span className="max-w-[220px] truncate">
                        {img.file.name}
                      </span>

                      <button
                        type="button"
                        onClick={() => removeDraftImage(img.id)}
                        className="shrink-0 text-[#8f8f95] transition hover:text-[#222]"
                      >
                        <X size={12} strokeWidth={2.4} />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <p className="mt-2 text-[11px] leading-[1.45] text-[#8f8f95]">
                Optional. Add up to 5 screenshots, product images, or your logo.
                Supported: JPG, PNG, WebP. Max 5MB each.
              </p>
            </div>
          </div>

          {error && (
            <p className="mt-3 text-center text-[12px] text-red-500">
              {error}
            </p>
          )}

          <button
            type="button"
            onClick={onContinue}
            disabled={saving}
            className="mt-5 h-10 w-full rounded-full bg-brand text-[14px] font-medium text-white transition hover:enabled:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {saving ? (
              <span className="flex items-center justify-center gap-2">
                <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/30 border-t-white" />
                Saving...
              </span>
            ) : (
              "Continue"
            )}
          </button>
        </div>
      </main>

      {/* Footer */}
      <div className="mt-auto pb-10">
        <div className="flex items-center justify-center gap-8 text-[12px] text-zinc-400">
          <Link href="#" className="transition-colors hover:text-zinc-600">
            Terms
          </Link>

          <Link href="#" className="transition-colors hover:text-zinc-600">
            Privacy
          </Link>
        </div>
      </div>
    </div>
  );
}