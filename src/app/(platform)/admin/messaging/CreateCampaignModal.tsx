"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { AlignHorizontalJustifyStart, AlertCircle } from "lucide-react";
import type { User } from "firebase/auth";
import { collection, doc, onSnapshot, serverTimestamp, setDoc } from "firebase/firestore";

import { db } from "@/lib/firebaseClient";

export type CampaignBaseOption = {
  organisationId: string;
  workspaceId: string;
  name: string;
  email?: string;
  country?: string;
};

type MessageMode = "connection" | "post_acceptance";
type OutreachPlatform = "reddit" | "linkedin" | "x";

const OUTREACH_PLATFORM_LOGOS: Record<OutreachPlatform, string> = {
  reddit: "https://cdn.brandfetch.io/reddit.com/w/64/h/64",
  linkedin: "https://cdn.brandfetch.io/linkedin.com/w/64/h/64",
  x: "https://cdn.brandfetch.io/x.com/w/64/h/64",
};

const OUTREACH_PLATFORM_LABELS: Record<OutreachPlatform, string> = {
  reddit: "Reddit",
  linkedin: "LinkedIn",
  x: "X",
};

function normalizeCampaignPlatform(
  value: unknown,
  campaignName = "",
): OutreachPlatform {
  const raw = clean(value).toLowerCase();
  const name = clean(campaignName).toLowerCase();

  if (
    raw === "linkedin" ||
    raw.includes("linkedin") ||
    name.includes("linkedin")
  ) {
    return "linkedin";
  }

  if (
    raw === "x" ||
    raw === "twitter" ||
    raw.includes("twitter") ||
    name.includes("twitter") ||
    /(^|\s|[-_/])x($|\s|[-_/])/.test(name)
  ) {
    return "x";
  }

  return "reddit";
}

type CampaignOption = {
  id: string;
  name: string;
  status: string;
  active: boolean;
  sourcePlatform: OutreachPlatform;
  connectionRequestMessage: string;
  postAcceptanceMessage: string;
  standardMessage: string;
  messagingConfigured: boolean;
  messagingSource: string;
};

type PersonalizationVariableKey =
  | "firstName"
  | "fullName"
  | "companyName"
  | "jobTitle";

type CampaignLeadPreview = {
  id: string;
  firstName: string;
  lastName: string;
  fullName: string;
  companyName: string;
  jobTitle: string;
};

type PersonalizationVariableOption = {
  key: PersonalizationVariableKey;
  label: string;
};

type CreateCampaignModalProps = {
  open: boolean;
  hasCampaigns: boolean;
  canEdit: boolean;
  user: User | null;

  organisationId?: string;
  workspaceId?: string;
  workspaceReady?: boolean;

  allowBaseSelection?: boolean;
  baseOptions?: CampaignBaseOption[];
  initialBaseKey?: string;

  ownerUidForReads?: string;
  workspaceIdForReads?: string;
  currentProjectId?: string;
  role?: string;
  accessScope?: string;
  projectReady?: boolean;
  campaignWebsiteBase?: string;
  appDomain?: string;

  resetKey: number;
  onClose: () => void;
  onCreated: () => void;
};

const MENU_EASE = [0.22, 1, 0.36, 1] as const;
const CARD_TRANSITION = { duration: 0.28, ease: MENU_EASE } as const;
const CONNECTION_NOTE_LIMIT = 120;

function clean(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeWorkspaceId(value: unknown): string {
  if (Array.isArray(value)) return normalizeWorkspaceId(value[0]);

  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return (
      normalizeWorkspaceId(record.ownerUidForReads) ||
      normalizeWorkspaceId(record.businessId) ||
      normalizeWorkspaceId(record.workspaceId) ||
      normalizeWorkspaceId(record.ownerUid) ||
      normalizeWorkspaceId(record.id)
    );
  }

  const raw = String(value ?? "").trim();
  if (!raw || raw === "null" || raw === "undefined" || raw === "[object Object]") {
    return "";
  }
  return raw;
}

function SearchIcon() {
  return (
    <svg width="16" height="16" fill="none" viewBox="0 0 16 16" className="size-4 text-zinc-400" aria-hidden="true">
      <path d="M11.5 11.5L14 14" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <circle cx="7" cy="7" r="4.75" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg width="16" height="16" fill="none" viewBox="0 0 16 16" className="size-4" aria-hidden="true">
      <path d="M3.5 8.5L6.5 11.5L12.5 4.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function PlusIcon() {
  return (
    <svg width="16" height="16" fill="none" viewBox="0 0 16 16" className="size-4" aria-hidden="true">
      <path d="M8 3V13M3 8H13" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

function FieldLabel({ children }: { children: React.ReactNode }) {
  return <div className="mb-2 text-left text-[12px] font-medium text-zinc-500">{children}</div>;
}

function SecondaryButton({ children, onClick }: { children: React.ReactNode; onClick?: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="select-none flex items-center relative cursor-pointer justify-center whitespace-nowrap font-medium transition-all rounded-full h-11 w-full bg-zinc-100 text-zinc-700 hover:bg-zinc-200 active:scale-99 px-5"
    >
      {children}
    </button>
  );
}


const PERSONALIZATION_VARIABLES: PersonalizationVariableOption[] = [
  { key: "firstName", label: "First name" },
  { key: "fullName", label: "Full name" },
  { key: "companyName", label: "Company name" },
  { key: "jobTitle", label: "Job title" },
];

const PERSONALIZATION_TOKEN_PATTERN =
  /{{\s*(firstName|fullName|companyName|jobTitle)\s*}}/g;

function recordValue(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function leadPreviewFromData(
  id: string,
  data: Record<string, unknown>,
): CampaignLeadPreview {
  const currentRole = recordValue(data.currentRole);
  const explicitFirstName = clean(data.firstName);
  const explicitLastName = clean(data.lastName);
  const displayName =
    clean(data.fullName) ||
    clean(data.displayName) ||
    clean(data.name) ||
    [explicitFirstName, explicitLastName].filter(Boolean).join(" ");

  const nameParts = displayName.split(/\s+/).filter(Boolean);
  const firstName = explicitFirstName || nameParts[0] || "";
  const lastName =
    explicitLastName ||
    (nameParts.length > 1 ? nameParts.slice(1).join(" ") : "");
  const fullName =
    displayName || [firstName, lastName].filter(Boolean).join(" ");

  return {
    id,
    firstName,
    lastName,
    fullName,
    companyName:
      clean(data.companyName) ||
      clean(data.currentCompany) ||
      clean(data.company) ||
      clean(currentRole.company) ||
      clean(currentRole.companyName),
    jobTitle:
      clean(data.jobTitle) ||
      clean(data.currentTitle) ||
      clean(data.position) ||
      clean(currentRole.position) ||
      clean(currentRole.title) ||
      clean(data.headline),
  };
}

function variableValue(
  lead: CampaignLeadPreview | null,
  key: PersonalizationVariableKey,
) {
  if (!lead) return "";
  return clean(lead[key]);
}

function variableFallbackLabel(key: PersonalizationVariableKey) {
  return (
    PERSONALIZATION_VARIABLES.find((variable) => variable.key === key)?.label ||
    key
  );
}

function usedPersonalizationVariables(template: string) {
  const used = new Set<PersonalizationVariableKey>();
  template.replace(
    PERSONALIZATION_TOKEN_PATTERN,
    (_match, key: PersonalizationVariableKey) => {
      used.add(key);
      return _match;
    },
  );
  return Array.from(used);
}

function renderedTemplateLength(
  template: string,
  lead: CampaignLeadPreview,
) {
  return Array.from(
    template.replace(
      PERSONALIZATION_TOKEN_PATTERN,
      (_match, key: PersonalizationVariableKey) => variableValue(lead, key),
    ),
  ).length;
}

function previewMessageParts(
  template: string,
  lead: CampaignLeadPreview | null,
) {
  const parts: Array<
    | { type: "text"; value: string }
    | {
        type: "variable";
        key: PersonalizationVariableKey;
        value: string;
        missing: boolean;
      }
  > = [];

  let lastIndex = 0;
  template.replace(
    PERSONALIZATION_TOKEN_PATTERN,
    (match, key: PersonalizationVariableKey, offset: number) => {
      if (offset > lastIndex) {
        parts.push({
          type: "text",
          value: template.slice(lastIndex, offset),
        });
      }

      const value = variableValue(lead, key);
      parts.push({
        type: "variable",
        key,
        value: value || `Missing ${variableFallbackLabel(key).toLowerCase()}`,
        missing: !value,
      });

      lastIndex = offset + match.length;
      return match;
    },
  );

  if (lastIndex < template.length) {
    parts.push({
      type: "text",
      value: template.slice(lastIndex),
    });
  }

  return parts;
}

type TemplateEditorProps = {
  value: string;
  onChange: (value: string) => void;
  previewLead: CampaignLeadPreview | null;
  disabled?: boolean;
  placeholder: string;
};

function escapeEditorHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function editorVariableHtml(
  key: PersonalizationVariableKey,
  previewLead: CampaignLeadPreview | null,
) {
  const resolved = variableValue(previewLead, key);
  const missing = !resolved;
  const display = resolved || `Missing ${variableFallbackLabel(key).toLowerCase()}`;
  const classes = missing
    ? "bg-red-50 text-red-600 ring-1 ring-inset ring-red-200"
    : "bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200";

  return `<span data-personalization-variable="${key}" contenteditable="false" class="mx-0.5 inline rounded-[5px] px-1 py-0.5 font-medium ${classes}" title="${escapeEditorHtml(variableFallbackLabel(key))}">${escapeEditorHtml(display)}</span>`;
}

function templateToEditorHtml(
  template: string,
  previewLead: CampaignLeadPreview | null,
) {
  let lastIndex = 0;
  const chunks: string[] = [];

  template.replace(
    PERSONALIZATION_TOKEN_PATTERN,
    (match, key: PersonalizationVariableKey, offset: number) => {
      if (offset > lastIndex) {
        chunks.push(
          escapeEditorHtml(template.slice(lastIndex, offset)).replace(/\n/g, "<br>"),
        );
      }
      chunks.push(editorVariableHtml(key, previewLead));
      lastIndex = offset + match.length;
      return match;
    },
  );

  if (lastIndex < template.length) {
    chunks.push(
      escapeEditorHtml(template.slice(lastIndex)).replace(/\n/g, "<br>"),
    );
  }

  return chunks.join("");
}

function editorNodeToTemplate(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return node.textContent || "";
  }

  if (!(node instanceof HTMLElement)) {
    return "";
  }

  const variableKey = node.dataset.personalizationVariable as
    | PersonalizationVariableKey
    | undefined;

  if (variableKey) {
    return `{{${variableKey}}}`;
  }

  if (node.tagName === "BR") {
    return "\n";
  }

  const body = Array.from(node.childNodes)
    .map(editorNodeToTemplate)
    .join("");

  if ((node.tagName === "DIV" || node.tagName === "P") && body) {
    return `${body}\n`;
  }

  return body;
}

function TemplateEditor({
  value,
  onChange,
  previewLead,
  disabled = false,
  placeholder,
}: TemplateEditorProps) {
  const editorRef = useRef<HTMLDivElement | null>(null);
  const savedRangeRef = useRef<Range | null>(null);
  const skipNextRenderRef = useRef(false);

  const writeEditor = () => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.innerHTML = templateToEditorHtml(value, previewLead);
  };

  useEffect(() => {
    if (skipNextRenderRef.current) {
      skipNextRenderRef.current = false;
      return;
    }
    writeEditor();
  }, [value, previewLead?.id, previewLead?.firstName, previewLead?.fullName, previewLead?.companyName, previewLead?.jobTitle]);

  const serializeEditor = () => {
    const editor = editorRef.current;
    if (!editor) return value;

    return Array.from(editor.childNodes)
      .map(editorNodeToTemplate)
      .join("")
      .replace(/\n{3,}/g, "\n\n")
      .replace(/\n$/, "");
  };

  const pushEditorChange = () => {
    skipNextRenderRef.current = true;
    onChange(serializeEditor());
  };

  const rememberSelection = () => {
    const editor = editorRef.current;
    const selection = window.getSelection();
    if (!editor || !selection || selection.rangeCount === 0) return;

    const range = selection.getRangeAt(0);
    if (editor.contains(range.commonAncestorContainer)) {
      savedRangeRef.current = range.cloneRange();
    }
  };

  const addVariable = (key: PersonalizationVariableKey) => {
    if (disabled) return;

    const editor = editorRef.current;
    if (!editor) return;

    let range = savedRangeRef.current;
    if (!range || !editor.contains(range.commonAncestorContainer)) {
      range = document.createRange();
      range.selectNodeContents(editor);
      range.collapse(false);
    }

    range.deleteContents();

    const span = document.createElement("span");
    const resolved = variableValue(previewLead, key);
    const missing = !resolved;
    span.dataset.personalizationVariable = key;
    span.contentEditable = "false";
    span.className = `mx-0.5 inline rounded-[5px] px-1 py-0.5 font-medium ${
      missing
        ? "bg-red-50 text-red-600 ring-1 ring-inset ring-red-200"
        : "bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200"
    }`;
    span.title = variableFallbackLabel(key);
    span.textContent =
      resolved || `Missing ${variableFallbackLabel(key).toLowerCase()}`;

    range.insertNode(span);

    const nextRange = document.createRange();
    nextRange.setStartAfter(span);
    nextRange.collapse(true);

    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(nextRange);
    savedRangeRef.current = nextRange.cloneRange();

    editor.focus();
    pushEditorChange();
  };

  const previewParts = previewMessageParts(value, previewLead);

  return (
    <div className="space-y-2">
      <div className="relative">
        {!value && !disabled ? (
          <div className="pointer-events-none absolute left-3.5 top-3 z-10 text-[14px] leading-5 text-zinc-400">
            {placeholder}
          </div>
        ) : null}

        <div
          ref={editorRef}
          role="textbox"
          aria-multiline="true"
          aria-disabled={disabled}
          contentEditable={!disabled}
          suppressContentEditableWarning
          onInput={pushEditorChange}
          onMouseUp={rememberSelection}
          onKeyUp={rememberSelection}
          onFocus={rememberSelection}
          className={`min-h-[124px] w-full whitespace-pre-wrap break-words rounded-[16px] border border-zinc-200 px-3.5 py-3 text-left text-[14px] leading-5 outline-none transition ${
            disabled
              ? "cursor-not-allowed bg-zinc-50 text-zinc-400"
              : "bg-white text-zinc-900 focus:border-brand focus:ring-1 focus:ring-brand"
          }`}
        />
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-[11px] text-zinc-400">
          Highlight text, then assign:
        </span>
        {PERSONALIZATION_VARIABLES.map((variable) => (
          <button
            key={variable.key}
            type="button"
            disabled={disabled}
            onMouseDown={(event) => {
              event.preventDefault();
              rememberSelection();
            }}
            onClick={() => addVariable(variable.key)}
            className="rounded-full border border-zinc-200 bg-white px-2.5 py-1 text-[11px] font-medium text-zinc-600 transition hover:border-zinc-300 hover:bg-zinc-50 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {variable.label}
          </button>
        ))}
      </div>

      {value.trim() ? (
        <div className="rounded-[14px] border border-zinc-200 bg-zinc-50/70 px-3.5 py-3">
          <div className="mb-2 flex items-center justify-between gap-3">
            <span className="text-[11px] font-medium text-zinc-500">Lead preview</span>
            <span className="max-w-[250px] truncate text-[10px] text-zinc-400">
              {previewLead
                ? [
                    previewLead.fullName || "Unnamed lead",
                    previewLead.jobTitle,
                    previewLead.companyName,
                  ]
                    .filter(Boolean)
                    .join(" · ")
                : "No campaign lead available yet"}
            </span>
          </div>

          <div className="whitespace-pre-wrap break-words text-[13px] leading-5 text-zinc-800">
            {previewParts.map((part, index) =>
              part.type === "text" ? (
                <React.Fragment key={`text-${index}`}>{part.value}</React.Fragment>
              ) : (
                <span
                  key={`${part.key}-${index}`}
                  title={variableFallbackLabel(part.key)}
                  className={`mx-0.5 inline rounded-[5px] px-1 py-0.5 font-medium ${
                    part.missing
                      ? "bg-red-50 text-red-600 ring-1 ring-inset ring-red-200"
                      : "bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200"
                  }`}
                >
                  {part.value}
                </span>
              ),
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export default function CreateCampaignModal({
  open,
  canEdit,
  user,
  organisationId: organisationIdProp = "",
  workspaceId: workspaceIdProp = "",
  workspaceReady: workspaceReadyProp,
  allowBaseSelection = false,
  baseOptions = [],
  initialBaseKey = "",
  projectReady: projectReadyProp,
  resetKey,
  onClose,
  onCreated,
}: CreateCampaignModalProps) {
  const defaultOrganisationId = useMemo(
    () => normalizeWorkspaceId(organisationIdProp),
    [organisationIdProp],
  );

  const defaultWorkspaceId = useMemo(
    () => normalizeWorkspaceId(workspaceIdProp),
    [workspaceIdProp],
  );

  const normalizedBaseOptions = useMemo(
    () =>
      baseOptions
        .map((base) => ({
          ...base,
          organisationId: normalizeWorkspaceId(base.organisationId),
          workspaceId: normalizeWorkspaceId(base.workspaceId),
          name: clean(base.name) || "Untitled base",
          email: clean(base.email),
          country: clean(base.country),
        }))
        .filter((base) => base.organisationId && base.workspaceId),
    [baseOptions],
  );

  const defaultBaseKey = useMemo(() => {
    if (initialBaseKey) return initialBaseKey;

    if (defaultOrganisationId && defaultWorkspaceId) {
      return `${defaultOrganisationId}:${defaultWorkspaceId}`;
    }

    return "";
  }, [
    defaultOrganisationId,
    defaultWorkspaceId,
    initialBaseKey,
  ]);

  const [selectedBaseKey, setSelectedBaseKey] = useState(defaultBaseKey);
  const [baseSearch, setBaseSearch] = useState("");

  const [selectedPlatform, setSelectedPlatform] =
    useState<OutreachPlatform>("linkedin");
  const [messageMode, setMessageMode] =
    useState<MessageMode>("connection");

  const [messageName, setMessageName] = useState("");
  const [connectionRequestMessage, setConnectionRequestMessage] =
    useState("");
  const [postAcceptanceMessage, setPostAcceptanceMessage] =
    useState("");
  const [standardMessage, setStandardMessage] =
    useState("");

  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  const [workspaceLeads, setWorkspaceLeads] =
    useState<CampaignLeadPreview[]>([]);
  const [workspaceLeadsLoading, setWorkspaceLeadsLoading] =
    useState(false);
  const [previewLeadIndex, setPreviewLeadIndex] =
    useState(0);

  const selectedBase = useMemo(
    () =>
      normalizedBaseOptions.find(
        (base) =>
          `${base.organisationId}:${base.workspaceId}` === selectedBaseKey,
      ) ?? null,
    [normalizedBaseOptions, selectedBaseKey],
  );

  const filteredBaseOptions = useMemo(() => {
    const query = baseSearch.trim().toLowerCase();

    if (!query) return normalizedBaseOptions;

    return normalizedBaseOptions.filter(
      (base) =>
        base.name.toLowerCase().includes(query) ||
        clean(base.email).toLowerCase().includes(query) ||
        clean(base.country).toLowerCase().includes(query),
    );
  }, [baseSearch, normalizedBaseOptions]);

  const organisationId = allowBaseSelection
    ? selectedBase?.organisationId || ""
    : defaultOrganisationId;

  const workspaceId = allowBaseSelection
    ? selectedBase?.workspaceId || ""
    : defaultWorkspaceId;

  const projectReady = Boolean(
    (workspaceReadyProp ?? projectReadyProp ?? true) &&
      user &&
      organisationId &&
      workspaceId,
  );

  useEffect(() => {
    if (!open) return;

    setSelectedBaseKey(defaultBaseKey);
    setBaseSearch("");
    setSelectedPlatform("linkedin");
    setMessageMode("connection");
    setMessageName("");
    setConnectionRequestMessage("");
    setPostAcceptanceMessage("");
    setStandardMessage("");
    setWorkspaceLeads([]);
    setWorkspaceLeadsLoading(false);
    setPreviewLeadIndex(0);
    setSaving(false);
    setErrorMessage("");
  }, [open, resetKey, defaultBaseKey]);

  useEffect(() => {
    if (!open) return;

    const bodyOverflow = document.body.style.overflow;
    const htmlOverflow = document.documentElement.style.overflow;

    document.body.style.overflow = "hidden";
    document.documentElement.style.overflow = "hidden";

    return () => {
      document.body.style.overflow = bodyOverflow;
      document.documentElement.style.overflow = htmlOverflow;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };

    window.addEventListener("keydown", handleKeyDown);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, onClose]);

  useEffect(() => {
    if (!open || !organisationId || !workspaceId) {
      setWorkspaceLeads([]);
      setWorkspaceLeadsLoading(false);
      setPreviewLeadIndex(0);
      return;
    }

    setWorkspaceLeadsLoading(true);

    const leadsRef = collection(
      db,
      "Organisation",
      organisationId,
      "WorkSpace",
      workspaceId,
      "Leads",
    );

    return onSnapshot(
      leadsRef,
      (snapshot) => {
        const nextLeads = snapshot.docs
          .map((document) =>
            leadPreviewFromData(
              document.id,
              document.data() as Record<string, unknown>,
            ),
          )
          .sort((first, second) =>
            (first.fullName || first.id).localeCompare(
              second.fullName || second.id,
            ),
          );

        setWorkspaceLeads(nextLeads);
        setWorkspaceLeadsLoading(false);

        setPreviewLeadIndex(
          nextLeads.length > 0
            ? Math.floor(Math.random() * nextLeads.length)
            : 0,
        );
      },
      (error) => {
        console.error(
          "Could not load workspace leads for message preview:",
          error,
        );
        setWorkspaceLeads([]);
        setWorkspaceLeadsLoading(false);
        setPreviewLeadIndex(0);
      },
    );
  }, [
    open,
    organisationId,
    workspaceId,
  ]);

  const selectPlatform = (
    platform: OutreachPlatform,
  ) => {
    setSelectedPlatform(platform);
    setMessageMode("connection");
    setErrorMessage("");
  };

  const isLinkedInMessaging =
    selectedPlatform === "linkedin";

  const activeMessage = isLinkedInMessaging
    ? messageMode === "connection"
      ? connectionRequestMessage
      : postAcceptanceMessage
    : standardMessage;

  const updateActiveMessage = (value: string) => {
    if (!isLinkedInMessaging) {
      setStandardMessage(value);
      setErrorMessage("");
      return;
    }

    if (messageMode === "connection") {
      setConnectionRequestMessage(
        value.slice(0, CONNECTION_NOTE_LIMIT),
      );
    } else {
      setPostAcceptanceMessage(value);
    }

    setErrorMessage("");
  };

  const previewLead =
    workspaceLeads.length > 0
      ? workspaceLeads[
          Math.min(
            previewLeadIndex,
            workspaceLeads.length - 1,
          )
        ]
      : null;

  const usedVariables = useMemo(
    () =>
      usedPersonalizationVariables(
        activeMessage,
      ),
    [activeMessage],
  );

  const variableCoverage = useMemo(
    () =>
      usedVariables.map((key) => ({
        key,
        missingCount:
          workspaceLeads.filter(
            (lead) =>
              !variableValue(lead, key),
          ).length,
      })),
    [
      usedVariables,
      workspaceLeads,
    ],
  );

  const hasAnyMessage = isLinkedInMessaging
    ? Boolean(
        connectionRequestMessage.trim() ||
          postAcceptanceMessage.trim(),
      )
    : Boolean(standardMessage.trim());

  const canSave =
    canEdit &&
    projectReady &&
    Boolean(messageName.trim()) &&
    hasAnyMessage &&
    !saving;

  const messageLibraryFlowId =
    "message-library";

  const saveMessaging = async () => {
    setErrorMessage("");

    if (!canEdit) {
      setErrorMessage(
        "Clients can view messages, but cannot edit.",
      );
      return;
    }

    if (!user) {
      setErrorMessage("Please sign in first.");
      return;
    }

    if (!organisationId || !workspaceId) {
      setErrorMessage(
        "The current Bantico workspace is not available.",
      );
      return;
    }

    const cleanName =
      messageName.trim();

    if (!cleanName) {
      setErrorMessage(
        "Add a message name first.",
      );
      return;
    }

    if (!hasAnyMessage) {
      setErrorMessage(
        "Write a message first.",
      );
      return;
    }

    setSaving(true);

    try {
      const flowRef = doc(
        db,
        "Organisation",
        organisationId,
        "WorkSpace",
        workspaceId,
        "AutomationFlows",
        messageLibraryFlowId,
      );

      await setDoc(
        flowRef,
        {
          id: messageLibraryFlowId,
          name: "Messaging library",
          status: "draft",
          active: false,
          source: "messages",
          organisationId,
          workspaceId,
          updatedAt:
            serverTimestamp(),
        },
        {
          merge: true,
        },
      );

      const messagesRef =
        collection(
          flowRef,
          "Messages",
        );

      const saveOneMessage = async ({
        body,
        kind,
        displayName,
      }: {
        body: string;
        kind:
          | "connection_request"
          | "post_acceptance"
          | "outreach";
        displayName: string;
      }) => {
        const cleanBody =
          body.trim();

        if (!cleanBody) return;

        const messageRef =
          doc(messagesRef);

        await setDoc(
          messageRef,
          {
            id: messageRef.id,
            name: displayName,
            body: cleanBody,
            type: "outreach",
            context: "post",
            active: true,
            status: "active",

            platform:
              selectedPlatform,
            sourcePlatform:
              selectedPlatform,
            channel:
              selectedPlatform,
            messageKind:
              kind,

            automationFlowId:
              messageLibraryFlowId,
            organisationId,
            workspaceId,

            source:
              "messaging_library",
            createdByUid:
              user.uid,
            updatedByUid:
              user.uid,

            ...(kind ===
            "connection_request"
              ? {
                  connectionRequestMessage:
                    cleanBody,
                }
              : {}),
            ...(kind ===
            "post_acceptance"
              ? {
                  postAcceptanceMessage:
                    cleanBody,
                }
              : {}),
            ...(kind === "outreach"
              ? {
                  standardMessage:
                    cleanBody,
                }
              : {}),

            createdAt:
              serverTimestamp(),
            updatedAt:
              serverTimestamp(),
          },
          {
            merge: true,
          },
        );
      };

      if (selectedPlatform === "linkedin") {
        const connection =
          connectionRequestMessage.trim();

        const afterAcceptance =
          postAcceptanceMessage.trim();

        const both =
          Boolean(connection) &&
          Boolean(afterAcceptance);

        await Promise.all([
          connection
            ? saveOneMessage({
                body: connection,
                kind:
                  "connection_request",
                displayName: both
                  ? `${cleanName} — Connection request`
                  : cleanName,
              })
            : Promise.resolve(),

          afterAcceptance
            ? saveOneMessage({
                body:
                  afterAcceptance,
                kind:
                  "post_acceptance",
                displayName: both
                  ? `${cleanName} — After acceptance`
                  : cleanName,
              })
            : Promise.resolve(),
        ]);
      } else {
        await saveOneMessage({
          body: standardMessage,
          kind: "outreach",
          displayName: cleanName,
        });
      }

      onCreated();
      onClose();
    } catch (error) {
      console.error(
        "Failed to save reusable messaging:",
        error,
      );

      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Failed to save message.",
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <AnimatePresence initial={false}>
      {open ? (
        <motion.div
          key="messaging-library-overlay"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{
            duration: 0.16,
            ease: "linear",
          }}
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              onClose();
            }
          }}
          className="fixed inset-0 z-[80] flex items-center justify-center overflow-visible bg-white/18 px-3 py-4 backdrop-blur-[3px] sm:px-4"
        >
          <motion.div
            data-open=""
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label="Add custom message"
            initial={{
              opacity: 0,
              y: -8,
              scale: 0.965,
              filter: "blur(4px)",
            }}
            animate={{
              opacity: 1,
              y: 0,
              scale: 1,
              filter: "blur(0px)",
            }}
            exit={{
              opacity: 0,
              y: -6,
              scale: 0.97,
              filter: "blur(4px)",
            }}
            transition={CARD_TRANSITION}
            style={{
              transformOrigin: "center",
            }}
            className="fixed left-1/2 top-1/2 z-40 flex w-[calc(100vw-24px)] max-w-[460px] max-h-[min(720px,calc(100vh-72px))] -translate-x-1/2 -translate-y-1/2 flex-col rounded-3xl bg-transparent outline-none overflow-visible shadow-[0px_1px_1px_rgba(0,0,0,0.04),0px_8px_24px_rgba(0,0,0,0.04)] sm:w-full"
          >
            <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-3xl bg-white">
              <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
                <div className="flex flex-col items-center gap-2.5 px-5 pt-6 pb-5 text-center sm:px-7 sm:pt-7 sm:pb-6">
                  <div className="mx-auto flex h-10 w-12 items-center justify-center rounded-full border border-brand text-brand">
                    <AlignHorizontalJustifyStart />
                  </div>

                  <h2 className="text-balance text-center text-xl font-medium leading-tight text-[#181924]">
                    Add custom message
                  </h2>

                  <p className="max-w-sm text-center font-light text-[#666666]">
                    Save reusable outreach messaging before you create a campaign.
                    You can select it later when setting up outreach.
                  </p>

                  {allowBaseSelection ? (
                    <div className="mt-2 w-full text-left">
                      <FieldLabel>
                        Customer base
                      </FieldLabel>

                      <div className="relative">
                        <span
                          className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400"
                          aria-hidden="true"
                        >
                          <SearchIcon />
                        </span>

                        <input
                          type="text"
                          value={baseSearch}
                          onChange={(event) =>
                            setBaseSearch(
                              event.target.value,
                            )
                          }
                          placeholder="Search customer bases..."
                          className="h-10 w-full rounded-[14px] border border-zinc-200 bg-white pl-9 pr-3 text-[13px] text-zinc-900 outline-none transition focus:border-zinc-300"
                        />
                      </div>

                      <div className="mt-2 max-h-[140px] space-y-1.5 overflow-y-auto pr-1 [scrollbar-width:thin]">
                        {filteredBaseOptions.map(
                          (base) => {
                            const key =
                              `${base.organisationId}:${base.workspaceId}`;
                            const selected =
                              key ===
                              selectedBaseKey;

                            return (
                              <button
                                key={key}
                                type="button"
                                onClick={() => {
                                  setSelectedBaseKey(
                                    key,
                                  );
                                  setErrorMessage(
                                    "",
                                  );
                                }}
                                className={`flex w-full items-center justify-between gap-3 rounded-[14px] border bg-white px-3 py-2.5 text-left transition ${
                                  selected
                                    ? "border-zinc-400"
                                    : "border-zinc-200 hover:border-zinc-300 hover:bg-zinc-50"
                                }`}
                              >
                                <span className="min-w-0 flex-1">
                                  <span className="block truncate text-[13px] font-medium text-zinc-900">
                                    {base.name}
                                  </span>
                                  <span className="mt-0.5 block truncate text-[11px] text-zinc-400">
                                    {[
                                      base.email,
                                      base.country,
                                    ]
                                      .filter(Boolean)
                                      .join(" · ") ||
                                      "Customer base"}
                                  </span>
                                </span>

                                <span
                                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                                    selected
                                      ? "border-zinc-400 bg-zinc-50 text-zinc-700"
                                      : "border-zinc-200 text-transparent"
                                  }`}
                                >
                                  {selected ? (
                                    <CheckIcon />
                                  ) : null}
                                </span>
                              </button>
                            );
                          },
                        )}
                      </div>
                    </div>
                  ) : null}

                  <div className="mt-2 flex w-full items-center justify-between gap-3 text-left">
                    <FieldLabel>
                      Platform
                    </FieldLabel>

                    <div
                      className="relative flex h-[36px] w-fit items-center rounded-full bg-zinc-100 p-[2px]"
                      role="group"
                      aria-label="Outreach platform"
                    >
                      <span
                        className="pointer-events-none absolute left-[2px] top-[2px] h-8 w-8 rounded-full bg-white shadow-sm transition-transform duration-200"
                        style={{
                          transform:
                            `translateX(${
                              selectedPlatform ===
                              "reddit"
                                ? 0
                                : selectedPlatform ===
                                    "linkedin"
                                  ? 32
                                  : 64
                            }px)`,
                        }}
                        aria-hidden="true"
                      />

                      {(
                        [
                          "reddit",
                          "linkedin",
                          "x",
                        ] as OutreachPlatform[]
                      ).map((platform) => (
                        <button
                          key={platform}
                          type="button"
                          title={
                            OUTREACH_PLATFORM_LABELS[
                              platform
                            ]
                          }
                          aria-label={`Save a ${
                            OUTREACH_PLATFORM_LABELS[
                              platform
                            ]
                          } message`}
                          aria-pressed={
                            selectedPlatform ===
                            platform
                          }
                          onClick={() =>
                            selectPlatform(
                              platform,
                            )
                          }
                          className="relative z-10 flex h-8 w-8 items-center justify-center rounded-full"
                        >
                          <img
                            src={
                              OUTREACH_PLATFORM_LOGOS[
                                platform
                              ]
                            }
                            alt=""
                            aria-hidden="true"
                            className="h-[15px] w-[15px] rounded-full object-cover"
                          />
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="mt-2 w-full text-left">
                    <FieldLabel>
                      Message name
                    </FieldLabel>

                    <input
                      value={messageName}
                      onChange={(event) => {
                        setMessageName(
                          event.target.value,
                        );
                        setErrorMessage("");
                      }}
                      placeholder="e.g. Founder first-touch"
                      className="h-10 w-full rounded-[14px] border border-zinc-200 bg-white px-3.5 text-[14px] text-zinc-900 outline-none transition placeholder:text-zinc-400 focus:border-brand focus:ring-1 focus:ring-brand"
                    />
                  </div>

                  {isLinkedInMessaging ? (
                    <div className="mt-1 w-full text-left">
                      <FieldLabel>
                        Message type
                      </FieldLabel>

                      <div className="flex w-full items-center rounded-full bg-zinc-100 p-1">
                        <button
                          type="button"
                          onClick={() =>
                            setMessageMode(
                              "connection",
                            )
                          }
                          className={`flex-1 whitespace-nowrap rounded-full px-3 py-1.5 text-[11px] font-medium leading-none transition ${
                            messageMode ===
                            "connection"
                              ? "bg-white text-zinc-900 shadow-sm"
                              : "text-zinc-500 hover:text-zinc-700"
                          }`}
                        >
                          Connection request
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            setMessageMode(
                              "post_acceptance",
                            )
                          }
                          className={`flex-1 whitespace-nowrap rounded-full px-3 py-1.5 text-[11px] font-medium leading-none transition ${
                            messageMode ===
                            "post_acceptance"
                              ? "bg-white text-zinc-900 shadow-sm"
                              : "text-zinc-500 hover:text-zinc-700"
                          }`}
                        >
                          After acceptance
                        </button>
                      </div>
                    </div>
                  ) : null}

                  <div className="mt-1 w-full text-left">
                    <div className="mb-2 flex items-center justify-between gap-3">
                      <FieldLabel>
                        {!isLinkedInMessaging
                          ? "Outreach message"
                          : messageMode ===
                              "connection"
                            ? "Connection request note"
                            : "Message after acceptance"}
                      </FieldLabel>

                      <span className="text-[11px] text-zinc-400">
                        {!isLinkedInMessaging
                          ? "Reusable message"
                          : messageMode ===
                              "connection"
                            ? `${Array.from(
                                connectionRequestMessage,
                              ).length}/${CONNECTION_NOTE_LIMIT}`
                            : "Reusable DM"}
                      </span>
                    </div>

                    <TemplateEditor
                      value={activeMessage}
                      onChange={
                        updateActiveMessage
                      }
                      previewLead={
                        previewLead
                      }
                      disabled={
                        !projectReady
                      }
                      placeholder={
                        !isLinkedInMessaging
                          ? `Write the ${OUTREACH_PLATFORM_LABELS[selectedPlatform]} outreach message...`
                          : messageMode ===
                              "connection"
                            ? "Optional note attached to the LinkedIn connection request..."
                            : "Write the message sent after the prospect accepts..."
                      }
                    />

                    <div className="mt-1.5 flex items-start justify-between gap-3 text-[11px] text-zinc-400">
                      <span className="max-w-[330px]">
                        Saved messages stay in
                        Messaging and can be reused
                        when you create a campaign.
                      </span>

                      <span className="shrink-0">
                        {workspaceLeadsLoading
                          ? "Loading preview…"
                          : workspaceLeads.length >
                              0
                            ? `${workspaceLeads.length} leads available`
                            : "No preview lead"}
                      </span>
                    </div>

                    {usedVariables.length >
                    0 ? (
                      <div className="mt-2 rounded-[14px] border border-zinc-200 bg-white px-3 py-2.5">
                        <div className="flex items-center justify-between gap-3">
                          <span className="text-[11px] font-medium text-zinc-600">
                            Personalization preview
                          </span>

                          {workspaceLeads.length >
                          1 ? (
                            <button
                              type="button"
                              onClick={() =>
                                setPreviewLeadIndex(
                                  (current) =>
                                    (
                                      current +
                                      1
                                    ) %
                                    workspaceLeads.length,
                                )
                              }
                              className="text-[10px] font-medium text-zinc-400 hover:text-zinc-700"
                            >
                              Preview another lead
                            </button>
                          ) : null}
                        </div>

                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {variableCoverage.map(
                            (item) => (
                              <span
                                key={item.key}
                                className={`rounded-full px-2 py-1 text-[10px] font-medium ${
                                  item.missingCount >
                                  0
                                    ? "bg-amber-50 text-amber-700"
                                    : "bg-emerald-50 text-emerald-700"
                                }`}
                              >
                                {variableFallbackLabel(
                                  item.key,
                                )}{" "}
                                ·{" "}
                                {item.missingCount >
                                0
                                  ? `${item.missingCount} missing`
                                  : "ready"}
                              </span>
                            ),
                          )}
                        </div>

                        <div className="mt-2 text-[11px] text-zinc-400">
                          This is only a preview.
                          Missing lead data does not
                          block saving the reusable
                          template.
                        </div>
                      </div>
                    ) : null}
                  </div>

                  {isLinkedInMessaging &&
                  hasAnyMessage ? (
                    <div className="mt-1 grid w-full grid-cols-2 gap-2 text-left">
                      <div className="rounded-[14px] border border-zinc-200 px-3 py-2.5">
                        <div className="text-[11px] text-zinc-400">
                          Connection request
                        </div>
                        <div className="mt-1 text-[12px] font-medium text-zinc-800">
                          {connectionRequestMessage.trim()
                            ? "Message added"
                            : "No message"}
                        </div>
                      </div>

                      <div className="rounded-[14px] border border-zinc-200 px-3 py-2.5">
                        <div className="text-[11px] text-zinc-400">
                          After acceptance
                        </div>
                        <div className="mt-1 text-[12px] font-medium text-zinc-800">
                          {postAcceptanceMessage.trim()
                            ? "Message added"
                            : "No message"}
                        </div>
                      </div>
                    </div>
                  ) : null}
                </div>
              </div>

              <div className="flex w-full shrink-0 flex-col items-center gap-4 border-t border-zinc-100 bg-white px-5 py-5 sm:px-7">
                {!hasAnyMessage ? (
                  <div className="w-full rounded-[14px] bg-zinc-50 px-3.5 py-2.5 text-[11px] text-zinc-500">
                    Add at least one message to save
                    it to your Messaging library.
                  </div>
                ) : null}

                {errorMessage ? (
                  <div className="flex w-full items-start gap-2 rounded-[16px] border border-red-200 bg-red-50 px-4 py-3 text-[13px] text-red-700">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <div>
                      {errorMessage}
                    </div>
                  </div>
                ) : null}

                <div className="flex w-full items-center gap-3">
                  <div className="w-1/2">
                    <SecondaryButton
                      onClick={onClose}
                    >
                      Cancel
                    </SecondaryButton>
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      void saveMessaging()
                    }
                    disabled={!canSave}
                    className="select-none flex h-11 flex-1 items-center justify-center whitespace-nowrap rounded-full bg-brand px-5 font-medium text-[#000] transition-all hover:opacity-90 active:scale-99 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    {saving
                      ? "Saving…"
                      : selectedPlatform ===
                            "linkedin" &&
                          connectionRequestMessage.trim() &&
                          postAcceptanceMessage.trim()
                        ? "Save messages"
                        : "Save message"}
                  </button>
                </div>
              </div>
            </div>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
