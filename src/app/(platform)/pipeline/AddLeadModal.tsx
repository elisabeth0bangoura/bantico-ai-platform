"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  Circle,
  LoaderCircle,
  Search,
  UserRound,
  X,
} from "lucide-react";
import {
  collection,
  doc,
  increment,
  serverTimestamp,
  setDoc,
  updateDoc,
} from "firebase/firestore";
import { onAuthStateChanged } from "firebase/auth";
import { auth, db } from "@/lib/firebaseClient";
import {
  identifyMixpanelUser,
  trackMixpanel,
} from "@/components/analytics/MixpanelAnalytics";

type StageOption = {
  id: string;
  label: string;
  dot: string;
  stages: string[];
  defaultStage: string;
};

type OpportunitySource =
  | "Reddit"
  | "LinkedIn"
  | "Email"
  | "Referral"
  | "Website"
  | "Other";

export type OpportunityRelationshipOption = {
  id: string;
  name: string;
  redditUsername: string;
  personKey: string;
  relationshipId?: string | null;
  conversationId?: string | null;
  subtitle?: string;
  avatarUrl?: string;
  website?: string;
  profileUrl?: string;
  source?: OpportunitySource;
};

type NewOpportunityData = {
  name: string;
  company: string;
  website?: string;
  location?: string;
  type?: "Lead" | "Prospect" | "Client" | "Partner" | "Churned";
  status?: string;
  revenue?: string;
  payment?: "Paid" | "Unpaid" | "Draft" | "Overdue" | "—";
  fit?: number | null;
  contactName?: string;
  priority?: string;
  priorityColor?: string;
  contractValue?: string;
  projectedCloseDate?: string | null;
  closeConfidence?: number;
  closeLostReason?: string;
  source: OpportunitySource;
  stage: string;
  lastContacted: unknown;
  notes: string;
  assignedTo: string;
  nextStep?: string;
  relationshipId?: string | null;
  conversationId?: string | null;
  redditUsername?: string;
  avatarUrl?: string;
  personKey?: string;
  profileUrl?: string;
};

type AddLeadModalProps = {
  open: boolean;
  stages: StageOption[];
  defaultStage?: string | null;
  title?: string;
  relationships?: OpportunityRelationshipOption[];
  relationshipsLoading?: boolean;
  userId?: string;
  organisationId?: string;
  workspaceId?: string;
  pipelineId?: string;
  onClose: () => void;
  onSave: (
    stage: string,
    data: NewOpportunityData,
  ) => void | Promise<void>;
};

function clean(value: unknown) {
  return String(value ?? "").trim();
}


function normalizeRelationshipSearch(value: unknown) {
  return clean(value)
    .toLowerCase()
    .replace(/^u\//, "")
    .replace(/^@/, "")
    .replace(/[^a-z0-9]+/g, "");
}

function normalizeStageId(value: unknown) {
  return (
    clean(value)
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "") || "new"
  );
}

function getMixpanelStageCategory(
  value: unknown,
) {
  const normalized =
    clean(value).toLowerCase();

  if (
    normalized === "new" ||
    normalized === "contacted" ||
    normalized === "replied" ||
    normalized === "interested" ||
    normalized === "qualified" ||
    normalized === "customer" ||
    normalized === "unqualified"
  ) {
    return normalized;
  }

  return normalized
    ? "custom"
    : "unknown";
}

function getInitials(value: string) {
  return value
    .replace(/^u\//i, "")
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

function OpportunityIcon() {
  return (
    <svg
      viewBox="0 0 64 64"
      aria-hidden="true"
      className="h-[18px] w-[18px] shrink-0 fill-current"
    >
      <path
        fillRule="evenodd"
        d="M32 46.9689C29.1398 48.8835 25.7003 50 22 50C12.0589 50 4 41.9411 4 32C4 22.0589 12.0589 14 22 14C25.7003 14 29.1398 15.1165 32 17.0311C34.8602 15.1165 38.2997 14 42 14C51.9411 14 60 22.0589 60 32C60 41.9411 51.9411 50 42 50C38.2997 50 34.8602 48.8835 32 46.9689ZM8 32C8 24.268 14.268 18 22 18C24.4686 18 26.7879 18.6389 28.8017 19.7604C25.8219 22.9721 24 27.2733 24 32C24 36.7267 25.8219 41.0279 28.8017 44.2396C26.7879 45.3611 24.4686 46 22 46C14.268 46 8 39.732 8 32ZM35.1983 19.7604C37.2121 18.6389 39.5314 18 42 18C49.732 18 56 24.268 56 32C56 39.732 49.732 46 42 46C39.5314 46 37.2121 45.3611 35.1983 44.2396C38.1781 41.0279 40 36.7267 40 32C40 27.2733 38.1781 23.9729 35.1983 19.7604ZM32 22.202C34.4744 24.7271 36 28.1854 36 32C36 35.8146 34.4744 39.2729 32 41.798C29.5256 39.2729 28 35.8146 28 32C28 28.1854 29.5256 24.7271 32 22.202Z"
      />
    </svg>
  );
}

function RelationshipAvatar({
  relationship,
}: {
  relationship: OpportunityRelationshipOption;
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [relationship.avatarUrl]);

  if (relationship.avatarUrl && !failed) {
    return (
      <span className="flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#f1f1f1]">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={relationship.avatarUrl}
          alt=""
          className="h-full w-full object-cover"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
        />
      </span>
    );
  }

  return (
    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#f1f1f1] text-[10px] font-semibold text-[#6f6f6f]">
      {getInitials(relationship.name) || <UserRound className="h-3.5 w-3.5" />}
    </span>
  );
}

export default function AddLeadModal({
  open,
  stages,
  defaultStage,
  title = "Create opportunity",
  relationships = [],
  relationshipsLoading = false,
  userId,
  organisationId,
  workspaceId,
  pipelineId,
  onClose,
  onSave,
}: AddLeadModalProps) {
  const [urlSearch, setUrlSearch] = useState("");
  const [authenticatedUserId, setAuthenticatedUserId] = useState(
    () => auth.currentUser?.uid || "",
  );

  useEffect(() => {
    const syncUrlSearch = () => {
      const nextSearch = window.location.search;

      setUrlSearch((currentSearch) =>
        currentSearch === nextSearch ? currentSearch : nextSearch,
      );
    };

    syncUrlSearch();
    window.addEventListener("popstate", syncUrlSearch);

    return () => {
      window.removeEventListener("popstate", syncUrlSearch);
    };
  }, []);

  useEffect(() => {
    const nextSearch = window.location.search;

    setUrlSearch((currentSearch) =>
      currentSearch === nextSearch ? currentSearch : nextSearch,
    );
  });

  const urlSearchParams = useMemo(
    () => new URLSearchParams(urlSearch),
    [urlSearch],
  );
  const [selectedRelationshipId, setSelectedRelationshipId] = useState("");
  const [opportunityName, setOpportunityName] = useState("");
  const [stage, setStage] = useState("");
  const [relationshipMenuOpen, setRelationshipMenuOpen] = useState(false);
  const [stageMenuOpen, setStageMenuOpen] = useState(false);
  const [relationshipQuery, setRelationshipQuery] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const opportunityInputRef = useRef<HTMLInputElement>(null);
  const relationshipMenuRef = useRef<HTMLDivElement>(null);
  const stageMenuRef = useRef<HTMLDivElement>(null);
  const modalViewedRef = useRef(false);

  const selectedRelationship = useMemo(
    () =>
      relationships.find(
        (relationship) => relationship.id === selectedRelationshipId,
      ) || null,
    [relationships, selectedRelationshipId],
  );

  const selectedStage = useMemo(
    () =>
      stages.find(
        (item) =>
          item.defaultStage === stage ||
          item.label === stage ||
          item.stages.includes(stage),
      ) || stages[0],
    [stage, stages],
  );

  const filteredRelationships = useMemo(() => {
    const rawQuery = relationshipQuery.trim().toLowerCase();
    const normalizedQuery = normalizeRelationshipSearch(relationshipQuery);
    if (!rawQuery) return relationships;

    return relationships.filter((relationship) => {
      const searchableValues = [
        relationship.name,
        relationship.redditUsername,
        relationship.personKey,
        relationship.subtitle,
      ].filter(Boolean);

      const rawSearchText = searchableValues.join(" ").toLowerCase();
      const normalizedSearchText = searchableValues
        .map(normalizeRelationshipSearch)
        .join(" ");

      return (
        rawSearchText.includes(rawQuery) ||
        (Boolean(normalizedQuery) &&
          normalizedSearchText.includes(normalizedQuery))
      );
    });
  }, [relationshipQuery, relationships]);

  useEffect(() => {
    return onAuthStateChanged(auth, (user) => {
      setAuthenticatedUserId(user?.uid || "");
    });
  }, []);

  useEffect(() => {
    if (!open) {
      modalViewedRef.current =
        false;
      return;
    }

    const currentUser =
      auth.currentUser;

    if (
      currentUser &&
      !modalViewedRef.current
    ) {
      modalViewedRef.current =
        true;

      identifyMixpanelUser(
        currentUser.uid,
      );

      trackMixpanel(
        "Pipeline Add Lead Viewed",
        {
          source:
            "pipeline",
          pipelineType:
            organisationId &&
            workspaceId &&
            pipelineId
              ? "workspace"
              : "standard",
          relationshipCount:
            relationships.length,
          stageCount:
            stages.length,
          defaultStageCategory:
            getMixpanelStageCategory(
              clean(defaultStage) ||
                stages[0]?.defaultStage ||
                stages[0]?.label ||
                "New",
            ),
        },
      );
    }

    setSelectedRelationshipId("");
    setOpportunityName("");
    setStage(
      clean(defaultStage) ||
        stages[0]?.defaultStage ||
        stages[0]?.label ||
        "New",
    );
    setRelationshipMenuOpen(false);
    setStageMenuOpen(false);
    setRelationshipQuery("");
    setSaving(false);
    setError(null);

    const focusTimer = window.setTimeout(() => {
      opportunityInputRef.current?.focus();
    }, 80);

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    return () => {
      window.clearTimeout(focusTimer);
      document.body.style.overflow = previousOverflow;
    };
  }, [
    defaultStage,
    open,
    organisationId,
    pipelineId,
    relationships.length,
    stages,
    workspaceId,
  ]);

  useEffect(() => {
    if (!open) return;

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !saving) onClose();
    }

    function handlePointerDown(event: PointerEvent) {
      const target = event.target as Node | null;
      if (!target) return;

      if (
        relationshipMenuRef.current &&
        !relationshipMenuRef.current.contains(target)
      ) {
        setRelationshipMenuOpen(false);
      }

      if (stageMenuRef.current && !stageMenuRef.current.contains(target)) {
        setStageMenuOpen(false);
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    document.addEventListener("pointerdown", handlePointerDown, true);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("pointerdown", handlePointerDown, true);
    };
  }, [onClose, open, saving]);

  if (!open) return null;

  const canCreate =
    Boolean(selectedRelationship) &&
    Boolean(opportunityName.trim()) &&
    Boolean(selectedStage?.defaultStage || stage) &&
    !saving;

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!selectedRelationship) {
      setError("Choose a relationship from All Relationships.");
      return;
    }

    if (!opportunityName.trim()) {
      setError("Enter an opportunity name.");
      opportunityInputRef.current?.focus();
      return;
    }

    const finalStage =
      selectedStage?.defaultStage || selectedStage?.label || stage || "New";
    const redditUsername = clean(
      selectedRelationship.redditUsername || selectedRelationship.name,
    ).replace(/^u\//i, "");

    if (!redditUsername) {
      setError("This Reddit relationship has no username.");
      return;
    }

    setSaving(true);
    setError(null);

    try {
      const profileUrl =
        clean(selectedRelationship.profileUrl) ||
        clean(selectedRelationship.website) ||
        `https://www.reddit.com/user/${encodeURIComponent(redditUsername)}`;
      const nextStep =
        finalStage.toLowerCase() === "contacted"
          ? "Wait for a response"
          : "Review opportunity";

      // Reddit opportunity data only. Do not add email or generic CRM fields
      // that are not part of the Reddit workflow.
      const opportunityData: NewOpportunityData = {
        name: redditUsername,
        company: `u/${redditUsername}`,
        website: profileUrl,
        type: "Lead",
        status: nextStep,
        source: "Reddit",
        stage: finalStage,
        lastContacted: null,
        notes: "",
        assignedTo: "",
        contactName: `u/${redditUsername}`,
        nextStep,
        relationshipId: selectedRelationship.relationshipId || null,
        conversationId: selectedRelationship.conversationId || null,
        redditUsername,
        ...(clean(selectedRelationship.avatarUrl)
          ? { avatarUrl: clean(selectedRelationship.avatarUrl) }
          : {}),
        personKey:
          clean(selectedRelationship.personKey) ||
          `reddit:${redditUsername.toLowerCase()}`,
        profileUrl,
      };

      const resolvedUserId = clean(
        userId || auth.currentUser?.uid || authenticatedUserId,
      );
      const resolvedOrganisationId = clean(
        organisationId ||
          urlSearchParams.get("organisationId") ||
          urlSearchParams.get("organizationId"),
      );
      const resolvedWorkspaceId = clean(
        workspaceId ||
          urlSearchParams.get("workspaceId") ||
          urlSearchParams.get("workspaceIdForReads"),
      );
      const resolvedPipelineId = clean(
        pipelineId || urlSearchParams.get("pipelineId"),
      );

      const isWorkspacePipeline =
        Boolean(resolvedOrganisationId) &&
        Boolean(resolvedWorkspaceId) &&
        Boolean(resolvedPipelineId);

      if (isWorkspacePipeline) {
        if (!resolvedUserId) {
          throw new Error(
            "You must be signed in before creating an opportunity.",
          );
        }

        const selectedStageId =
          clean(selectedStage?.id) || normalizeStageId(finalStage);

        const stagePeopleCollection = collection(
          db,
          "Organisation",
          resolvedOrganisationId,
          "WorkSpace",
          resolvedWorkspaceId,
          "Pipeline",
          resolvedPipelineId,
          "Stages",
          selectedStageId,
          "People",
        );

        const opportunityRef = doc(stagePeopleCollection);
        const createdAt = serverTimestamp();

        const firestoreOpportunity = {
          id: opportunityRef.id,
          opportunityId: opportunityRef.id,
          name: redditUsername,
          displayName: `u/${redditUsername}`,
          company: `u/${redditUsername}`,
          contactName: `u/${redditUsername}`,
          opportunityName: opportunityName.trim(),
          nextStep,
          status: nextStep,
          source: "Reddit" as const,
          stage: finalStage,
          stageId: selectedStageId,
          redditUsername,
          personKey:
            clean(selectedRelationship.personKey) ||
            `reddit:${redditUsername.toLowerCase()}`,
          profileUrl,
          website: profileUrl,
          ...(clean(selectedRelationship.avatarUrl)
            ? { avatarUrl: clean(selectedRelationship.avatarUrl) }
            : {}),
          ...(clean(selectedRelationship.relationshipId)
            ? { relationshipId: clean(selectedRelationship.relationshipId) }
            : {}),
          ...(clean(selectedRelationship.conversationId)
            ? { conversationId: clean(selectedRelationship.conversationId) }
            : {}),
          relationshipOptionId: selectedRelationship.id,
          pipelineId: resolvedPipelineId,
          organisationId: resolvedOrganisationId,
          workspaceId: resolvedWorkspaceId,
          ownerUid: resolvedUserId,
          ownerUidForReads: resolvedUserId,
          type: "Lead" as const,
          active: true,
          archived: false,
          deleted: false,
          lastContacted: null,
          createdAt,
          updatedAt: createdAt,
          firestorePath:
            `Organisation/${resolvedOrganisationId}/` +
            `WorkSpace/${resolvedWorkspaceId}/` +
            `Pipeline/${resolvedPipelineId}/Stages/${selectedStageId}/` +
            `People/${opportunityRef.id}`,
        };

        await setDoc(opportunityRef, firestoreOpportunity);

        try {
          await updateDoc(
            doc(
              db,
              "Organisation",
              resolvedOrganisationId,
              "WorkSpace",
              resolvedWorkspaceId,
              "Pipeline",
              resolvedPipelineId,
            ),
            {
              leadCount: increment(1),
              contactCount: increment(1),
              totalContacts: increment(1),
              updatedAt: serverTimestamp(),
            },
          );
        } catch (counterError) {
          console.warn(
            "Opportunity saved, but pipeline counters were not updated.",
            counterError,
          );
        }

        identifyMixpanelUser(
          resolvedUserId,
        );

        trackMixpanel(
          "Pipeline Lead Added",
          {
            source:
              "pipeline",
            pipelineType:
              "workspace",
            leadSource:
              "Reddit",
            stageCategory:
              getMixpanelStageCategory(
                finalStage,
              ),
            hasRelationship:
              Boolean(
                clean(
                  selectedRelationship.relationshipId,
                ),
              ),
            hasConversation:
              Boolean(
                clean(
                  selectedRelationship.conversationId,
                ),
              ),
            method:
              "manual",
          },
        );
      } else {
        // The parent Pipeline page owns the canonical
        // "Pipeline Lead Added" event after onSave succeeds.
        await onSave(finalStage, opportunityData);
      }

      onClose();
    } catch (saveError) {
      const currentUser =
        auth.currentUser;

      if (currentUser) {
        identifyMixpanelUser(
          currentUser.uid,
        );

        trackMixpanel(
          "Pipeline Lead Creation Failed",
          {
            source:
              "pipeline",
            errorName:
              saveError instanceof Error
                ? saveError.name ||
                  "Error"
                : "Error",
            stageCategory:
              getMixpanelStageCategory(
                finalStage,
              ),
          },
        );
      }

      setError(
        saveError instanceof Error
          ? saveError.message
          : "The opportunity could not be created.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/[0.14] px-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !saving) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="create-opportunity-title"
        className="grid w-full max-w-[540px] overflow-visible rounded-[10px] border border-black/[0.08] bg-white shadow-[0_8px_24px_rgba(0,0,0,0.12),0_1px_3px_rgba(0,0,0,0.08)]"
      >
        <div className="flex items-center gap-1 p-3">
          <h2
            id="create-opportunity-title"
            className="flex min-w-0 flex-1 items-center gap-1 text-[13px] font-medium text-[#252525]"
          >
            <span className="flex h-5 w-5 shrink-0 items-center justify-center text-[#555555]">
              <OpportunityIcon />
            </span>
            <span className="truncate">{title}</span>
          </h2>

          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label="Close create opportunity modal"
            className="flex h-6 w-6 items-center justify-center rounded-[6px] text-[#777777] hover:bg-black/[0.05] disabled:cursor-default disabled:opacity-40"
          >
            <X className="h-4 w-4" strokeWidth={1.8} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col">
          <div className="flex flex-col gap-4 px-4 py-3">
            <div
              className="flex flex-col gap-1.5"
              ref={relationshipMenuRef}
            >
              <label className="flex items-center text-[12px] font-medium text-[#858585]">
                Relationship
                <span className="ml-0.5 text-[#d65656]">*</span>
              </label>

              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setRelationshipMenuOpen((current) => !current);
                    setStageMenuOpen(false);
                    setRelationshipQuery("");
                  }}
                  className="flex h-8 w-full items-center gap-2 rounded-[6px] border border-[#d8d8d8] bg-white px-2 text-left text-[13px] text-[#303030] hover:border-[#bdbdbd]"
                >
                  {selectedRelationship ? (
                    <>
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#f1f1f1]">
                        {selectedRelationship.avatarUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={selectedRelationship.avatarUrl}
                            alt=""
                            className="h-full w-full object-cover"
                            referrerPolicy="no-referrer"
                          />
                        ) : (
                          <UserRound className="h-3 w-3 text-[#8b8b8b]" />
                        )}
                      </span>
                      <span className="min-w-0 flex-1 truncate">
                        {selectedRelationship.name}
                      </span>
                    </>
                  ) : (
                    <>
                      <UserRound
                        className="h-4 w-4 shrink-0 text-[#8b8b8b]"
                        strokeWidth={1.7}
                      />
                      <span className="min-w-0 flex-1 truncate text-[#a0a0a0]">
                        Select a relationship
                      </span>
                    </>
                  )}
                  <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#8b8b8b]" />
                </button>

                {relationshipMenuOpen ? (
                  <div className="absolute left-0 right-0 top-[36px] z-[10020] overflow-hidden rounded-[8px] border border-black/[0.09] bg-white p-1 shadow-[0_10px_28px_rgba(0,0,0,0.12),0_1px_2px_rgba(0,0,0,0.05)]">
                    <div className="mb-1 flex h-8 items-center gap-2 rounded-[6px] border border-[#dedede] px-2">
                      <Search className="h-3.5 w-3.5 text-[#9a9a9a]" />
                      <input
                        autoFocus
                        value={relationshipQuery}
                        onChange={(event) =>
                          setRelationshipQuery(event.target.value)
                        }
                        placeholder="Search Opportunity Feed or relationships"
                        className="min-w-0 flex-1 bg-transparent text-[12px] text-[#303030] outline-none placeholder:text-[#a5a5a5]"
                      />
                    </div>

                    <div className="max-h-[250px] overflow-y-auto">
                      {relationshipsLoading ? (
                        <div className="flex items-center justify-center gap-2 px-2 py-5 text-[11px] text-[#999999]">
                          <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                          Loading relationships…
                        </div>
                      ) : null}

                      {!relationshipsLoading
                        ? filteredRelationships.map((relationship) => (
                            <button
                              key={relationship.id}
                              type="button"
                              onClick={() => {
                                const currentUser =
                                  auth.currentUser;

                                if (
                                  currentUser &&
                                  relationship.id !==
                                    selectedRelationshipId
                                ) {
                                  identifyMixpanelUser(
                                    currentUser.uid,
                                  );

                                  trackMixpanel(
                                    "Pipeline Relationship Selected",
                                    {
                                      source:
                                        "pipeline",
                                      relationshipSource:
                                        relationship.source ||
                                        "Reddit",
                                      hasRelationship:
                                        Boolean(
                                          clean(
                                            relationship.relationshipId,
                                          ),
                                        ),
                                      hasConversation:
                                        Boolean(
                                          clean(
                                            relationship.conversationId,
                                          ),
                                        ),
                                    },
                                  );
                                }

                                setSelectedRelationshipId(relationship.id);
                                setRelationshipMenuOpen(false);
                                setRelationshipQuery("");
                              }}
                              className="flex min-h-11 w-full items-center gap-2 rounded-[6px] px-2 text-left hover:bg-[#f5f5f5]"
                            >
                              <RelationshipAvatar relationship={relationship} />
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-[12px] font-medium text-[#303030]">
                                  {relationship.name}
                                </span>
                                <span className="block truncate text-[10px] text-[#999999]">
                                  {relationship.subtitle || "Reddit relationship"}
                                </span>
                              </span>
                              {selectedRelationshipId === relationship.id ? (
                                <Check className="h-3.5 w-3.5 text-[#666666]" />
                              ) : null}
                            </button>
                          ))
                        : null}

                      {!relationshipsLoading &&
                      filteredRelationships.length === 0 ? (
                        <div className="px-3 py-5 text-center text-[11px] leading-4 text-[#999999]">
                          {relationships.length === 0
                            ? "No people were found in Opportunity Feed lists or All Relationships."
                            : "No matching relationships found."}
                        </div>
                      ) : null}
                    </div>
                  </div>
                ) : null}
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="flex items-center text-[12px] font-medium text-[#858585]">
                Opportunity
                <span className="ml-0.5 text-[#d65656]">*</span>
              </label>
              <input
                ref={opportunityInputRef}
                value={opportunityName}
                maxLength={75}
                onChange={(event) => setOpportunityName(event.target.value)}
                placeholder="Opportunity name"
                className="h-8 w-full rounded-[6px] border border-[#d8d8d8] bg-white px-2 text-[13px] text-[#303030] outline-none placeholder:text-[#a0a0a0] hover:border-[#bdbdbd] focus:border-[#8f8f8f] focus:ring-2 focus:ring-black/[0.04]"
              />
            </div>

            <div className="flex flex-col gap-1.5" ref={stageMenuRef}>
              <label className="flex items-center text-[12px] font-medium text-[#858585]">
                Stage
                <span className="ml-0.5 text-[#d65656]">*</span>
              </label>

              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setStageMenuOpen((current) => !current);
                    setRelationshipMenuOpen(false);
                  }}
                  className="flex h-8 w-full items-center gap-2 rounded-[6px] border border-[#d8d8d8] bg-white px-2 text-left text-[13px] text-[#303030] hover:border-[#bdbdbd]"
                >
                  <Circle
                    className="h-[10px] w-[10px] shrink-0"
                    fill={selectedStage?.dot || "#D4D4D8"}
                    stroke={selectedStage?.dot || "#D4D4D8"}
                  />
                  <span className="min-w-0 flex-1 truncate">
                    {selectedStage?.label || stage || "New"}
                  </span>
                  <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#8b8b8b]" />
                </button>

                {stageMenuOpen ? (
                  <div className="absolute left-0 right-0 top-[36px] z-[10020] overflow-hidden rounded-[8px] border border-black/[0.09] bg-white p-1 shadow-[0_10px_28px_rgba(0,0,0,0.12),0_1px_2px_rgba(0,0,0,0.05)]">
                    {stages.map((option) => {
                      const selected =
                        selectedStage?.id === option.id ||
                        selectedStage?.label === option.label;

                      return (
                        <button
                          key={option.id}
                          type="button"
                          onClick={() => {
                            const nextStage =
                              option.defaultStage ||
                              option.label;

                            if (
                              nextStage !==
                              stage
                            ) {
                              const currentUser =
                                auth.currentUser;

                              if (currentUser) {
                                identifyMixpanelUser(
                                  currentUser.uid,
                                );

                                trackMixpanel(
                                  "Pipeline Lead Stage Selected",
                                  {
                                    source:
                                      "pipeline",
                                    fromStageCategory:
                                      getMixpanelStageCategory(
                                        stage,
                                      ),
                                    toStageCategory:
                                      getMixpanelStageCategory(
                                        nextStage,
                                      ),
                                  },
                                );
                              }

                              setStage(
                                nextStage,
                              );
                            }

                            setStageMenuOpen(false);
                          }}
                          className="flex h-9 w-full items-center gap-2 rounded-[6px] px-2 text-left text-[12px] text-[#303030] hover:bg-[#f5f5f5]"
                        >
                          <Circle
                            className="h-[10px] w-[10px] shrink-0"
                            fill={option.dot}
                            stroke={option.dot}
                          />
                          <span className="min-w-0 flex-1 truncate">
                            {option.label}
                          </span>
                          {selected ? (
                            <Check className="h-3.5 w-3.5 text-[#666666]" />
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            </div>

            {error ? (
              <div className="rounded-[6px] bg-[#fff3f3] px-2.5 py-2 text-[11px] leading-4 text-[#b34e4e]">
                {error}
              </div>
            ) : null}
          </div>

          <div className="flex items-center justify-end gap-2 px-4 py-3">
            <button
              type="submit"
              disabled={!canCreate}
              className="inline-flex h-7 items-center justify-center gap-1.5 rounded-[6px] border border-[#d6d6d6] bg-white px-2.5 text-[12px] font-medium text-[#303030] shadow-[0_1px_2px_rgba(0,0,0,0.04)] hover:bg-[#f7f7f7] disabled:cursor-default disabled:opacity-45"
            >
              {saving ? (
                <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
              ) : null}
              {saving ? "Creating…" : "Create"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}