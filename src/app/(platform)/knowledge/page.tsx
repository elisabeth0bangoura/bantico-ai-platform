"use client";

import {
  ArrowUp,
  BookOpen,
  Bot,
  Box,
  ChevronRight,
  ChevronDown,
  Copy,
  FileText,
  Info,
  Link2,
  MessageCircle,
  MoreHorizontal,
  Paperclip,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import {
  useEffect,
  useMemo,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import { createPortal } from "react-dom";

type KnowledgeScope = "Workspace" | "Personal";

type KnowledgeFile = {
  id: string;
  name: string;
  scope: KnowledgeScope;
  type: "Document" | "Website" | "Text";
  updatedAt: string;
};

type AddKnowledgeMode = "file" | "website" | "text";

function Section({
  title,
  files,
  expanded,
  onToggle,
  onSelectFile,
  selectedFileId,
}: {
  title: KnowledgeScope;
  files: KnowledgeFile[];
  expanded: boolean;
  onToggle: () => void;
  onSelectFile: (file: KnowledgeFile) => void;
  selectedFileId: string | null;
}) {
  return (
    <section className="group/section flex flex-col gap-px">
      <div className="flex h-5 w-full items-start gap-1 px-[10px] text-[12px] font-[425] text-black/50">
        <button
          type="button"
          onClick={onToggle}
          aria-label={`${expanded ? "Collapse" : "Expand"} ${title}`}
          className="flex h-4 w-4 shrink-0 items-center justify-center"
        >
          <ChevronDown
            className={[
              "h-3.5 w-3.5 transition-transform duration-150",
              expanded ? "" : "-rotate-90",
            ].join(" ")}
            strokeWidth={1.7}
          />
        </button>

        <button
          type="button"
          onClick={onToggle}
          className="min-w-0 truncate"
        >
          {title}
        </button>

        <button
          type="button"
          aria-label={`${title} information`}
          className="flex h-4 w-4 shrink-0 items-center justify-center opacity-0 transition-opacity duration-150 focus-visible:opacity-100 group-hover/section:opacity-100"
        >
          <Info className="h-3.5 w-3.5" strokeWidth={1.7} />
        </button>
      </div>

      {expanded ? (
        <div>
          {files.length === 0 ? (
            <p className="flex h-8 items-center pl-[30px] text-[12px] text-black/35">
              No files
            </p>
          ) : (
            <div className="mt-1 space-y-px">
              {files.map((file) => {
                const selected = selectedFileId === file.id;

                return (
                  <button
                    key={file.id}
                    type="button"
                    onClick={() => onSelectFile(file)}
                    className={[
                      "group flex min-h-[34px] w-full items-center gap-2 rounded-[6px] px-[10px] pl-[30px] text-left transition-colors",
                      selected
                        ? "bg-black/[0.055]"
                        : "hover:bg-black/[0.035]",
                    ].join(" ")}
                  >
                    <FileText
                      className="h-3.5 w-3.5 shrink-0 text-black/50"
                      strokeWidth={1.7}
                    />

                    <span className="min-w-0 flex-1 truncate text-[12px] font-[425] text-[#262626]">
                      {file.name}
                    </span>

                    <MoreHorizontal
                      className="h-3.5 w-3.5 shrink-0 text-black/35 opacity-0 group-hover:opacity-100"
                      strokeWidth={1.7}
                    />
                  </button>
                );
              })}
            </div>
          )}
        </div>
      ) : null}
    </section>
  );
}

function AddKnowledgePanel({
  open,
  onClose,
  onOpenChat,
}: {
  open: boolean;
  onClose: () => void;
  onOpenChat: () => void;
}) {
  const [fileOpen, setFileOpen] = useState(true);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!open) return;

    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }

    document.addEventListener("keydown", handleEscape);
    return () => document.removeEventListener("keydown", handleEscape);
  }, [open, onClose]);

  if (!mounted || !open) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[2147483647] bg-black/[0.08]"
      onMouseDown={(event) => {
        if (event.currentTarget === event.target) {
          onClose();
        }
      }}
    >
      <aside
        className="absolute bottom-[8px] right-[8px] top-[8px] flex w-[min(560px,calc(100vw-32px))] min-w-0 flex-col overflow-hidden rounded-[12px] border border-black/[0.08] bg-[#fafafa] shadow-[0_18px_70px_rgba(0,0,0,0.16)]"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="flex h-[44px] shrink-0 items-center justify-between px-[10px]">
          <div className="flex min-w-0 flex-1 items-center gap-[4px]">
            <button
              type="button"
              className="inline-flex h-6 min-w-0 items-center gap-[6px] truncate rounded-[6px] px-[2px] text-[13px] font-[500] text-[#262626] hover:bg-black/[0.04]"
            >
              <Box className="h-[18px] w-[18px] shrink-0" strokeWidth={1.7} />
              <span className="truncate">System</span>
            </button>

            <span className="w-[10px] text-center text-[13px] font-[500] text-black/30">
              /
            </span>

            <div className="inline-flex h-6 min-w-0 items-center gap-[6px] truncate px-[2px] text-[13px] font-[500] text-[#262626]">
              <Box className="h-[18px] w-[18px] shrink-0" strokeWidth={1.7} />
              <span className="truncate">Add knowledge</span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-[6px]">
            <button
              type="button"
              aria-label="Copy panel link"
              className="flex h-6 w-6 items-center justify-center rounded-[6px] text-[#262626] hover:bg-black/[0.04]"
            >
              <Link2 className="h-[18px] w-[18px]" strokeWidth={1.7} />
            </button>

            <button
              type="button"
              aria-label="Close panel"
              onClick={onClose}
              className="flex h-6 w-6 items-center justify-center rounded-[6px] text-[#262626] hover:bg-black/[0.04]"
            >
              <X className="h-[18px] w-[18px]" strokeWidth={1.8} />
            </button>
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="flex min-h-full flex-col px-[32px] pb-[28px] pt-[24px]">
            <div className="mb-[24px] flex items-start gap-[16px]">
              <div className="flex h-[48px] w-[48px] shrink-0 items-center justify-center rounded-[8px] border border-black/[0.09] bg-white">
                <Box className="h-[32px] w-[32px] text-black/45" strokeWidth={1.5} />
              </div>

              <div className="flex min-w-0 flex-1 pt-[8px]">
                <h1 className="break-words text-[20px] font-[500] leading-[1.25] tracking-[-0.02em] text-[#262626]">
                  Add knowledge
                </h1>
              </div>
            </div>

            <section className="mb-[18px]">
              <div className="flex h-[30px] items-center text-[13px] font-[425] text-black/45">
                Description
              </div>

              <p className="text-[13px] font-[425] leading-[20px] text-[#262626]">
                Build and maintain a knowledge base from PDFs, images,
                websites, pasted text, company information, product details,
                policies, research, and other sources that give Bantico useful
                context.
              </p>
            </section>

            <section className="mb-[18px]">
              <div className="flex h-[30px] items-center text-[13px] font-[425] text-black/45">
                Files
              </div>

              <button
                type="button"
                onClick={() => setFileOpen((current) => !current)}
                className="group flex h-[36px] w-full items-center gap-[6px] rounded-[6px] px-[6px] text-left hover:bg-black/[0.04]"
              >
                <ChevronRight
                  className={[
                    "h-[15px] w-[15px] shrink-0 text-black/45 transition-transform",
                    fileOpen ? "rotate-90" : "",
                  ].join(" ")}
                  strokeWidth={1.7}
                />
                <FileText className="h-[18px] w-[18px] shrink-0 text-black/50" strokeWidth={1.7} />
                <span className="min-w-0 flex-1 truncate text-[13px] font-[425] text-[#262626]">
                  skill.md
                </span>
              </button>
            </section>

            {fileOpen ? (
              <section className="overflow-hidden rounded-[10px] border border-black/[0.09] bg-white px-[24px] py-[20px]">
                <div className="mb-[16px] text-[13px] font-[425] text-black/45">
                  skill.md
                </div>

                <article className="space-y-[16px] text-[13px] font-[425] leading-[20px] text-[#262626]">
                  <h2 className="text-[22px] font-[600] leading-[1.2] tracking-[-0.025em]">
                    Add Knowledge
                  </h2>

                  <p>
                    A skill for building and maintaining a structured,
                    persistent knowledge base for Bantico.
                  </p>

                  <h3 className="text-[17px] font-[600]">
                    The core idea
                  </h3>

                  <p>
                    Instead of re-deriving company context for every customer
                    interaction, Bantico incrementally stores and maintains the
                    information your team wants its automations and AI to use.
                  </p>

                  <p>
                    Add business details, product catalogs, brand voice,
                    policies, FAQs, research, ideal customer information, and
                    other reusable context.
                  </p>

                  <h3 className="text-[17px] font-[600]">
                    Supported sources
                  </h3>

                  <ul className="list-disc space-y-[6px] pl-[18px]">
                    <li>PDFs, documents, images, and spreadsheets</li>
                    <li>Websites and public pages</li>
                    <li>Pasted text and internal notes</li>
                    <li>Company, product, and customer information</li>
                  </ul>
                </article>
              </section>
            ) : null}
          </div>
        </div>

        <footer className="flex shrink-0 items-center justify-between border-t border-black/[0.07] bg-[#fafafa] px-[12px] py-[10px]">
          <span className="text-[11px] text-black/40">
            System skill
          </span>

          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenChat();
            }}
            className="inline-flex h-7 items-center gap-[6px] rounded-[6px] border border-black/[0.1] bg-white px-[9px] text-[12px] font-[500] text-[#262626] shadow-[0_1px_2px_rgba(0,0,0,0.04)] hover:bg-black/[0.02]"
          >
            <MessageCircle className="h-[15px] w-[15px]" strokeWidth={1.7} />
            Use in chat
          </button>
        </footer>
      </aside>
    </div>,
    document.body,
  );
}

function AddKnowledgeChat({
  onBack,
}: {
  onBack: () => void;
}) {
  const [message, setMessage] = useState("");

  return (
    <div className="flex h-full min-h-0 w-full flex-col bg-[#fafafa]">
      <header className="flex h-[44px] shrink-0 items-center justify-between px-[14px]">
        <div className="flex min-w-0 items-center gap-[8px]">
          <MessageCircle
            className="h-[17px] w-[17px] shrink-0 text-[#262626]"
            strokeWidth={1.7}
          />
          <span className="truncate text-[13px] font-[500] text-[#262626]">
            Add knowledge
          </span>

          <button
            type="button"
            aria-label="Chat options"
            className="flex h-6 w-6 items-center justify-center rounded-[6px] text-black/55 hover:bg-black/[0.04]"
          >
            <MoreHorizontal className="h-4 w-4" strokeWidth={1.7} />
          </button>
        </div>

        <div className="flex items-center gap-[6px]">
          <button
            type="button"
            aria-label="Copy page link"
            className="flex h-6 w-6 items-center justify-center rounded-[6px] text-[#262626] hover:bg-black/[0.04]"
          >
            <Link2 className="h-[17px] w-[17px]" strokeWidth={1.7} />
          </button>

          <button
            type="button"
            onClick={onBack}
            className="inline-flex h-6 items-center gap-[4px] rounded-[6px] border border-black/[0.1] bg-white px-[7px] text-[12px] font-[500] text-[#262626] shadow-[0_1px_2px_rgba(0,0,0,0.04)] hover:bg-black/[0.02]"
          >
            <Plus className="h-[17px] w-[17px]" strokeWidth={1.7} />
            New chat
          </button>
        </div>
      </header>

      <div className="relative min-h-0 flex-1">
        <div className="h-full overflow-y-auto px-[18px] pb-[160px] pt-[36px]">
          <div className="mx-auto w-full max-w-[716px]">
            <div className="flex justify-end">
              <div className="inline-flex max-w-[70%] items-center gap-[8px] rounded-[10px] bg-black/[0.035] px-[12px] py-[8px] text-[15px] font-[450] leading-[1.5] text-[#262626]">
                <BookOpen
                  className="h-[18px] w-[18px] shrink-0"
                  strokeWidth={1.7}
                />
                Add knowledge
              </div>
            </div>

            <div className="mt-[56px]">
              <div className="mb-[10px] flex items-center gap-[6px] text-[13px] font-[450] text-black/55">
                <Bot className="h-4 w-4" strokeWidth={1.7} />
                Bantico
              </div>

              <button
                type="button"
                className="flex items-center gap-[8px] text-[13px] text-black/45 hover:text-black/65"
              >
                <span>Prepared the Add knowledge assistant</span>
              </button>

              <div className="mt-[14px] max-w-[680px] text-[15px] font-[450] leading-[1.5] text-[#262626]">
                I’m ready to help build your knowledge base. What would you
                like to add about your business, products, customers, policies,
                or brand voice?
              </div>

              <div className="mt-[10px] flex gap-[4px] opacity-0 transition-opacity hover:opacity-100">
                <button
                  type="button"
                  aria-label="Copy response"
                  className="flex h-6 w-6 items-center justify-center rounded-[6px] text-black/40 hover:bg-black/[0.04]"
                >
                  <Copy className="h-4 w-4" strokeWidth={1.7} />
                </button>

                <button
                  type="button"
                  aria-label="Regenerate response"
                  className="flex h-6 w-6 items-center justify-center rounded-[6px] text-black/40 hover:bg-black/[0.04]"
                >
                  <RotateCcw className="h-4 w-4" strokeWidth={1.7} />
                </button>
              </div>
            </div>
          </div>
        </div>

        <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#fafafa] via-[#fafafa] to-transparent px-[18px] pb-[12px] pt-[54px]">
          <form
            className="pointer-events-auto mx-auto w-full max-w-[660px]"
            onSubmit={(event) => {
              event.preventDefault();
              setMessage("");
            }}
          >
            <div className="min-h-[70px] rounded-[10px] border border-black/[0.08] bg-white p-[10px] shadow-[0_4px_20px_rgba(0,0,0,0.06)]">
              <textarea
                value={message}
                onChange={(event) => setMessage(event.target.value)}
                placeholder="Ask Bantico"
                className="h-[34px] w-full resize-none bg-transparent text-[14px] text-[#262626] outline-none placeholder:text-black/35"
              />

              <div className="mt-[4px] flex items-center justify-between">
                <div className="flex items-center gap-[2px]">
                  <button
                    type="button"
                    aria-label="Recent chats"
                    className="flex h-6 w-6 items-center justify-center rounded-[6px] text-black/55 hover:bg-black/[0.04]"
                  >
                    <RotateCcw className="h-4 w-4" strokeWidth={1.7} />
                  </button>

                  <button
                    type="button"
                    aria-label="Chat settings"
                    className="flex h-6 w-6 items-center justify-center rounded-[6px] text-black/55 hover:bg-black/[0.04]"
                  >
                    <SlidersHorizontal
                      className="h-4 w-4"
                      strokeWidth={1.7}
                    />
                  </button>
                </div>

                <div className="flex items-center gap-[4px]">
                  <button
                    type="button"
                    aria-label="Attach file"
                    className="flex h-6 w-6 items-center justify-center rounded-[6px] text-black/55 hover:bg-black/[0.04]"
                  >
                    <Paperclip className="h-4 w-4" strokeWidth={1.7} />
                  </button>

                  <button
                    type="submit"
                    disabled={!message.trim()}
                    aria-label="Send message"
                    className="flex h-7 w-7 items-center justify-center rounded-[7px] bg-[#e9e9e9] text-white transition-colors enabled:bg-[#262626] enabled:hover:bg-black disabled:cursor-default"
                  >
                    <ArrowUp className="h-4 w-4" strokeWidth={1.9} />
                  </button>
                </div>
              </div>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}

export default function KnowledgePage() {
  const [files, setFiles] = useState<KnowledgeFile[]>([]);
  const [workspaceOpen, setWorkspaceOpen] = useState(true);
  const [personalOpen, setPersonalOpen] = useState(true);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [selectedFileId, setSelectedFileId] = useState<string | null>(null);

  useEffect(() => {
    function handlePointerDown(event: MouseEvent) {
      const target = event.target as Element | null;

      if (!target?.closest("[data-add-knowledge-menu-root]")) {
        setAddMenuOpen(false);
      }
    }

    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setAddMenuOpen(false);
      }
    }

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleEscape);

    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleEscape);
    };
  }, []);

  const workspaceFiles = useMemo(
    () => files.filter((file) => file.scope === "Workspace"),
    [files],
  );

  const personalFiles = useMemo(
    () => files.filter((file) => file.scope === "Personal"),
    [files],
  );

  const selectedFile =
    files.find((file) => file.id === selectedFileId) ?? null;

  function addFile(file: KnowledgeFile) {
    setFiles((current) => [...current, file]);
    setSelectedFileId(file.id);
  }

  return (
    <div
      className="relative flex h-full min-h-0 w-full flex-1 flex-col overflow-hidden bg-[#fafafa] text-[#262626]"
      style={{
        fontFamily:
          '"Inter", ui-sans-serif, system-ui, -apple-system, sans-serif',
      }}
    >
      <AddKnowledgePanel
        open={addModalOpen}
        onClose={() => setAddModalOpen(false)}
        onOpenChat={() => setChatOpen(true)}
      />

      {chatOpen ? (
        <AddKnowledgeChat onBack={() => setChatOpen(false)} />
      ) : (
      <div className="flex min-h-0 flex-1">
        <aside className="flex w-[300px] shrink-0 flex-col border-r border-black/[0.07] bg-[#fafafa]">
          <header className="flex h-[44px] w-full items-center justify-between px-[14px] py-[10px]">
            <div className="flex min-w-[140px] flex-1 items-center gap-1.5">
              <div className="inline-flex h-6 min-w-[24px] max-w-[280px] items-center justify-center gap-1.5 truncate rounded-[6px] px-[2px] text-[13px] font-[500] text-[#262626]">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center">
                  <BookOpen
                    className="h-[18px] w-[18px]"
                    strokeWidth={1.7}
                  />
                </span>
                <span className="min-w-0 truncate leading-5">
                  Knowledge
                </span>
              </div>
            </div>

            <div
              className="relative flex shrink-0 items-center gap-1.5"
              data-add-knowledge-menu-root
            >
              <button
                type="button"
                onClick={() => setAddMenuOpen((current) => !current)}
                aria-label="Add knowledge"
                aria-expanded={addMenuOpen}
                aria-haspopup="menu"
                className="flex h-6 w-6 items-center justify-center rounded-[6px] text-[#262626] hover:bg-black/[0.04]"
              >
                <Plus className="h-[18px] w-[18px]" strokeWidth={1.8} />
              </button>

              {addMenuOpen ? (
                <div
                  role="menu"
                  className="absolute right-0 top-[30px] z-[100] w-[180px] overflow-hidden rounded-[8px] bg-white p-[4px] shadow-[0_0_0_0.5px_rgba(0,0,0,0.12),0_6px_18px_rgba(0,0,0,0.08)]"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      setAddMenuOpen(false);
                      setAddModalOpen(true);
                    }}
                    className="flex h-[32px] w-full items-center gap-[8px] rounded-[6px] px-[8px] text-left text-[12px] font-[425] text-[#262626] hover:bg-black/[0.04]"
                  >
                    <Plus
                      className="h-[16px] w-[16px] shrink-0"
                      strokeWidth={1.8}
                    />
                    <span>Add knowledge</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setAddMenuOpen(false);
                      setChatOpen(true);
                    }}
                    className="flex h-[32px] w-full items-center gap-[8px] rounded-[6px] px-[8px] text-left text-[12px] font-[425] text-[#262626] hover:bg-black/[0.04]"
                  >
                    <Sparkles
                      className="h-[16px] w-[16px] shrink-0"
                      strokeWidth={1.8}
                    />
                    <span>Add knowledge in chat</span>
                  </button>
                </div>
              ) : null}
            </div>
          </header>

          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-2 pb-4 pt-2">
            <Section
              title="Workspace"
              files={workspaceFiles}
              expanded={workspaceOpen}
              onToggle={() => setWorkspaceOpen((current) => !current)}
              onSelectFile={(file) => setSelectedFileId(file.id)}
              selectedFileId={selectedFileId}
            />

            <Section
              title="Personal"
              files={personalFiles}
              expanded={personalOpen}
              onToggle={() => setPersonalOpen((current) => !current)}
              onSelectFile={(file) => setSelectedFileId(file.id)}
              selectedFileId={selectedFileId}
            />
          </div>

          <div className="shrink-0 px-2 pb-3" />
        </aside>

        <main className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[#fafafa]">
          {selectedFile ? (
            <div className="flex h-full w-full flex-col">
              <header className="flex h-[44px] shrink-0 items-center justify-between border-b border-black/[0.06] px-[14px]">
                <div className="flex min-w-0 items-center gap-2">
                  <FileText
                    className="h-4 w-4 shrink-0 text-black/55"
                    strokeWidth={1.7}
                  />
                  <span className="truncate text-[13px] font-[500]">
                    {selectedFile.name}
                  </span>
                </div>

                <button
                  type="button"
                  aria-label="File options"
                  className="flex h-6 w-6 items-center justify-center rounded-[6px] hover:bg-black/[0.04]"
                >
                  <MoreHorizontal
                    className="h-4 w-4"
                    strokeWidth={1.7}
                  />
                </button>
              </header>

              <div className="flex flex-1 items-center justify-center">
                <div className="max-w-[420px] text-center">
                  <div className="text-[15px] font-[500]">
                    {selectedFile.name}
                  </div>
                  <div className="mt-2 text-[13px] leading-5 text-black/50">
                    This {selectedFile.type.toLowerCase()} is available as
                    context for Bantico automations, customer conversations,
                    and AI answers.
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="flex h-full w-full flex-1 items-center justify-center">
              <div className="flex max-w-[320px] flex-col items-start gap-2">
                <div className="flex w-full flex-col items-start gap-1">
                  <div className="text-[15px] font-[500] text-[#262626]">
                    Knowledge
                  </div>
                  <div className="whitespace-normal break-words text-[13px] font-[425] leading-[18px] text-black/55">
                    Give Bantico context about your business, products,
                    customers, policies, and brand voice.
                  </div>
                </div>

                <div className="flex flex-col items-start gap-[6px]">
                  <button
                    type="button"
                    onClick={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      setAddModalOpen(true);
                    }}
                    className="inline-flex h-6 items-center justify-center gap-1 rounded-[6px] border border-black/[0.12] bg-white px-[7px] py-[2px] text-[12px] font-[500] text-[#262626] shadow-[0_1px_2px_rgba(0,0,0,0.05)] hover:bg-black/[0.02]"
                  >
                    <Plus className="h-5 w-5" strokeWidth={1.8} />
                    Add knowledge
                  </button>

                  <button
                    type="button"
                    onClick={() => setChatOpen(true)}
                    className="inline-flex h-8 items-center justify-center gap-[7px] rounded-[7px] bg-white px-[10px] text-[12px] font-[425] text-[#404040] shadow-[0_0_0_0.5px_rgba(0,0,0,0.10),0_4px_12px_rgba(0,0,0,0.08)] hover:bg-black/[0.02]"
                  >
                    <Sparkles
                      className="h-[16px] w-[16px]"
                      strokeWidth={1.8}
                    />
                    Add knowledge in chat
                  </button>
                </div>
              </div>
            </div>
          )}
        </main>
      </div>
      )}
    </div>
  );
}