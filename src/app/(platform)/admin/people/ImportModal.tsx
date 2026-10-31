"use client";

import React, { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Info, Upload, X } from "lucide-react";
import { collection, doc, serverTimestamp, writeBatch } from "firebase/firestore";
import { db } from "@/lib/firebaseClient";
import { AG_MODAL_CSS } from "../experiments/NewExperimentModal";

type Rec = Record<string, unknown>;
const text = (value: unknown): string => typeof value === "string" ? value.trim() : "";

/* ---------------- Import (CSV / Excel XLSX) ---------------- */
/*
 * Upload a CSV or XLSX (a LinkedIn export, Excel spreadsheet, Apollo…),
 * map its columns, and the people are added to the workspace Leads collection.
 * Duplicates (same email or LinkedIn URL) are skipped. Optionally the list is
 * attached to an experiment, so its results roll up there.
 */

type FieldKey = "firstName" | "lastName" | "fullName" | "email" | "company" | "title" | "location" | "linkedin" | "streetAddress" | "city" | "state" | "postalCode" | "country" | "industry";
const IMPORT_FIELDS: Array<{ key: FieldKey; label: string; match: RegExp }> = [
  { key: "firstName", label: "First name", match: /^(first[\s_-]*name|firstname|vorname|given)/i },
  { key: "lastName", label: "Last name", match: /^(last[\s_-]*name|lastname|surname|nachname|family)/i },
  { key: "fullName", label: "Full name", match: /^(full[\s_-]*name|name|contact|person)$/i },
  { key: "email", label: "Email", match: /(e-?mail)/i },
  { key: "company", label: "Company", match: /^(company|organisation|organization|firma|account|company name)/i },
  { key: "title", label: "Job title", match: /^(position|title|job[\s_-]*title|role|headline)/i },
  { key: "location", label: "General location (optional)", match: /^(location|region|ort)$/i },
  { key: "streetAddress", label: "Street address", match: /^(address|street|street[\s_-]*address|business[\s_-]*address)$/i },
  { key: "city", label: "City", match: /^(city|town)$/i },
  { key: "state", label: "State / region", match: /^(state|province|state[\s_-]*code|region)$/i },
  { key: "postalCode", label: "ZIP / postal code", match: /^(zip([\s_-]*code)?|zipcode|postal[\s_-]*code|postcode)$/i },
  { key: "country", label: "Country", match: /^(country|country[\s_-]*name)$/i },
  { key: "industry", label: "Industry", match: /^(industry([\s_-]*type)?|sector|vertical|business[\s_-]*type)$/i },
  { key: "linkedin", label: "LinkedIn URL", match: /^(person[\s_-]*linkedin|linkedin(\s*(url|profile))?|^url$|profile[\s_-]*url)$/i },
];

/** Small CSV parser: quotes, escaped quotes, newlines inside quotes, comma/semicolon/tab. */
function parseCsv(raw: string): string[][] {
  const textIn = raw.replace(/^﻿/, "");
  const firstLine = textIn.split(/\r?\n/, 1)[0] || "";
  const sample = textIn.slice(0, 5000);
  const delim = [",", ";", "\t"].map((d) => [d, (sample.match(new RegExp(d === "\t" ? "\t" : `\\${d}`, "g")) || []).length] as const)
    .sort((a, b) => b[1] - a[1])[0][0] || (firstLine.includes(";") ? ";" : ",");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;
  for (let i = 0; i < textIn.length; i += 1) {
    const ch = textIn[i];
    if (inQuotes) {
      if (ch === '"') {
        if (textIn[i + 1] === '"') { cell += '"'; i += 1; } else inQuotes = false;
      } else cell += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === delim) { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && textIn[i + 1] === "\n") i += 1;
      row.push(cell); cell = "";
      if (row.some((c) => c.trim())) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim())) rows.push(row);
  return rows;
}

/** Read CSV and Excel into the same rows/columns structure regardless of reader version. */
const workbookCellText = (value: unknown): string => {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString().slice(0, 10) : "";
  return String(value).trim();
};

type ImportSheet = { name: string; rows: string[][] };

/** Converts read-excel-file v9 worksheets into the existing column-mapping format. */
function normalizeExcelWorkbook(workbook: unknown): ImportSheet[] {
  if (!Array.isArray(workbook) || workbook.length === 0) return [];
  const rowsOf = (rows: unknown): string[][] =>
    Array.isArray(rows)
      ? rows.filter(Array.isArray).map((row: unknown[]) => row.map(workbookCellText))
      : [];

  // Older read-excel-file versions return the first worksheet as rows[][] directly.
  if (Array.isArray(workbook[0])) {
    return [{ name: "Sheet 1", rows: rowsOf(workbook) }];
  }

  // Modern versions use { sheet, data }; older v8 uses { name, rows }.
  return workbook.flatMap((raw: unknown, index: number) => {
    if (!raw || typeof raw !== "object") return [];
    const entry = raw as Record<string, unknown>;
    const values = Array.isArray(entry.data) ? entry.data : entry.rows;
    if (!Array.isArray(values)) return [];
    return [{
      name: workbookCellText(entry.sheet || entry.name) || `Sheet ${index + 1}`,
      rows: rowsOf(values),
    }];
  });
}

/** LinkedIn CSV exports can have descriptive lines before the real header row. */
function importHeaderIndex(rows: string[][]): number {
  const known = IMPORT_FIELDS.map((f) => f.match);
  const found = rows.slice(0, 15).findIndex((r) =>
    r.filter((c) => known.some((match) => match.test(c.trim()))).length >= 2,
  );
  return Math.max(0, found);
}

const normUrl = (v: string) => v.trim().toLowerCase().replace(/^https?:\/\/(www\.)?/, "").replace(/\/+$/, "").split("?")[0];

/** Bantico-branded select: a real white popover, not the macOS dark native menu. */
type ImportSelectOption = { value: string; label: string };
function ImportSelect({ id, label, value, options, onChange }: {
  id?: string;
  label: string;
  value: string;
  options: ImportSelectOption[];
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const selectedIndex = options.findIndex((option) => option.value === value);
  const selectedLabel = options[selectedIndex]?.label || options[0]?.label || "Select column";

  // Keep the listbox INSIDE this field, in normal document flow. It must
  // never be portalled to the page or positioned outside the import dialog.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!wrapperRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  useEffect(() => {
    if (!open || !menuRef.current) return;
    // Scroll only the popover, never the entire page or the import modal.
    const menu = menuRef.current;
    const item = menu.querySelectorAll<HTMLElement>("[role=option]")[activeIndex];
    if (!item) return;
    const menuBox = menu.getBoundingClientRect();
    const itemBox = item.getBoundingClientRect();
    if (itemBox.top < menuBox.top) menu.scrollTop -= menuBox.top - itemBox.top;
    else if (itemBox.bottom > menuBox.bottom) menu.scrollTop += itemBox.bottom - menuBox.bottom;
  }, [open, activeIndex]);

  const toggle = () => {
    setActiveIndex(Math.max(0, selectedIndex));
    setOpen((previous) => !previous);
  };
  const choose = (next: string) => {
    onChange(next);
    setOpen(false);
    triggerRef.current?.focus();
  };
  const onKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) { toggle(); return; }
      setActiveIndex((current) => Math.max(0, Math.min(options.length - 1, current + (event.key === "ArrowDown" ? 1 : -1))));
    } else if (event.key === "Home" && open) {
      event.preventDefault(); setActiveIndex(0);
    } else if (event.key === "End" && open) {
      event.preventDefault(); setActiveIndex(options.length - 1);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (!open) toggle();
      else if (options[activeIndex]) choose(options[activeIndex].value);
    } else if (event.key === "Escape" && open) {
      event.preventDefault(); setOpen(false);
    }
  };

  return (
    <div ref={wrapperRef} className="im-selectWrap">
      <button
        ref={triggerRef}
        type="button"
        id={id}
        className={`im-selectBtn${open ? " is-open" : ""}`}
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={toggle}
        onKeyDown={onKeyDown}
      >
        <span className="im-selectValue" title={selectedLabel}>{selectedLabel}</span>
        <ChevronDown size={16} strokeWidth={1.8} className={`im-selectChevron${open ? " is-open" : ""}`} aria-hidden="true" />
      </button>
      {open ? (
        <div
          ref={menuRef}
          className="im-selectMenu"
          role="listbox"
          aria-label={label}
          onMouseDown={(event) => event.preventDefault()}
        >
          {options.map((option, index) => (
            <button
              key={`${index}-${option.value}`}
              type="button"
              role="option"
              aria-selected={option.value === value}
              className={`im-selectOption${option.value === value ? " is-selected" : ""}${activeIndex === index ? " is-active" : ""}`}
              onMouseEnter={() => setActiveIndex(index)}
              onClick={() => choose(option.value)}
            >
              <span>{option.label}</span>
              {option.value === value ? <Check size={15} strokeWidth={2} aria-hidden="true" /> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function ImportModal({ open, onClose, orgId, wsId, uid, existing, experiments, initialMode = "add", targetListName }: {
  initialMode?: "add" | "enrich";
  targetListName?: string;
  open: boolean;
  onClose: () => void;
  orgId: string;
  wsId: string;
  uid: string;
  existing: Rec[];
  experiments: Array<{ id: string; name: string; email: boolean }>;
}) {
  const [step, setStep] = useState<0 | 1 | 2 | 3>(0);
  const [fileName, setFileName] = useState("");
  const [headers, setHeaders] = useState<string[]>([]);
  const [data, setData] = useState<string[][]>([]);
  const [sheets, setSheets] = useState<ImportSheet[]>([]);
  const [sheetIndex, setSheetIndex] = useState(0);
  const [parsing, setParsing] = useState(false);
  const [map, setMap] = useState<Record<FieldKey, number>>({} as Record<FieldKey, number>);
  const [listName, setListName] = useState("");
  const [experimentId, setExperimentId] = useState("");
  const [error, setError] = useState("");
  const [dragging, setDragging] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [result, setResult] = useState<{ added: number; dupes: number; invalid: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [importMode, setImportMode] = useState<"add" | "enrich">("add");
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setStep(0); setFileName(""); setHeaders([]); setData([]); setSheets([]); setSheetIndex(0); setMap({} as Record<FieldKey, number>);
    setListName(targetListName || ""); setExperimentId(""); setImportMode(targetListName ? "enrich" : initialMode); setError(""); setProgress({ done: 0, total: 0 }); setResult(null); setBusy(false); setParsing(false);
  }, [open, initialMode, targetListName]);

  if (!open) return null;

  // CSV and XLSX share the existing column mapping, duplicate detection and import flow.
  const showSheet = (sheet: ImportSheet): boolean => {
    const headerIndex = importHeaderIndex(sheet.rows);
    const head = (sheet.rows[headerIndex] || []).map((h) => h.trim());
    const body = sheet.rows.slice(headerIndex + 1).filter((r) => r.some((c) => c.trim()));
    if (!head.length || !body.length) {
      setError("We couldn't find a header and contact rows in this sheet.");
      return false;
    }
    const guess = {} as Record<FieldKey, number>;
    IMPORT_FIELDS.forEach((f) => {
      const i = head.findIndex((h, idx) => f.match.test(h) && !Object.values(guess).includes(idx));
      if (i >= 0) guess[f.key] = i;
    });
    setHeaders(head);
    setData(body);
    setMap(guess);
    setStep(1);
    setError("");
    return true;
  };

  const readFile = async (file: File) => {
    if (parsing || busy) return;
    setError("");
    if (!/\.(csv|tsv|txt|xlsx)$/i.test(file.name)) {
      setError("Please upload a CSV or Excel (.xlsx) file.");
      return;
    }
    setParsing(true);
    try {
      let parsedSheets: ImportSheet[];
      if (/\.xlsx$/i.test(file.name)) {
        // read-excel-file v9 returns [{ sheet, data }] for all worksheets.
        // Install the dependency in the Bantico project: npm install read-excel-file@^9
        const { default: readExcelFile } = await import("read-excel-file/browser");
        parsedSheets = normalizeExcelWorkbook(await readExcelFile(file));
      } else {
        parsedSheets = [{ name: "CSV", rows: parseCsv(await file.text()) }];
      }
      const candidates = parsedSheets.filter((sheet) => sheet.rows.some((r) => r.some((c) => c.trim())));
      if (!candidates.length) throw new Error("No spreadsheet rows found");
      // Choose a worksheet with recognizable contact columns when possible.
      const firstMatching = candidates.findIndex((sheet) => {
        const head = sheet.rows[importHeaderIndex(sheet.rows)] || [];
        return IMPORT_FIELDS.some((field) => head.some((cell) => field.match.test(cell)));
      });
      const initialIndex = firstMatching >= 0 ? firstMatching : 0;
      if (!showSheet(candidates[initialIndex])) return;
      setSheets(candidates);
      setSheetIndex(initialIndex);
      setFileName(file.name);
      if (!targetListName) setListName(file.name.replace(/\.[^.]+$/, "").slice(0, 60));
    } catch (err) {
      console.error("[Bantico People] Couldn't read contact file:", err);
      const reason = err instanceof Error ? err.message : String(err);
      if (/password|encrypted|protected/i.test(reason)) {
        setError("This Excel file is password-protected. Please save an unprotected .xlsx copy and try again.");
      } else if (/excel reader isn't available|cannot find module|module not found/i.test(reason)) {
        setError("Excel support is missing. In your Bantico project, run npm install read-excel-file@^9 and restart the development server.");
      } else if (/no spreadsheet rows|sheet|cell|zip|xml|xlsx|workbook|file/i.test(reason)) {
        setError(`Couldn't parse this spreadsheet: ${reason.slice(0, 180)}. Try re-saving it as .xlsx in Excel, or export a CSV.`);
      } else {
        setError(`Couldn't read this file: ${reason.slice(0, 180)}. Check the browser console for details.`);
      }
    } finally {
      setParsing(false);
    }
  };

  const val = (r: string[], k: FieldKey) => (map[k] !== undefined && map[k] >= 0 ? (r[map[k]] || "").trim() : "");
  const hasKey = importMode === "enrich" ? (map.email ?? -1) >= 0 : (map.email ?? -1) >= 0 || (map.linkedin ?? -1) >= 0;

  /** Map address fields without changing a contact's outreach status or ownership. */
  const geographyOf = (r: string[]) => {
    const streetAddress = val(r, "streetAddress");
    const city = val(r, "city");
    const state = val(r, "state");
    const postalCode = val(r, "postalCode");
    const country = val(r, "country");
    const industry = val(r, "industry");
    const loc = val(r, "location") || [city, state, postalCode, country].filter(Boolean).join(", ");
    return {
      ...(streetAddress ? { streetAddress } : {}),
      ...(city ? { city } : {}),
      ...(state ? { state } : {}),
      ...(postalCode ? { postalCode } : {}),
      ...(country ? { country } : {}),
      ...(industry ? { industry } : {}),
      ...(loc ? { location: loc } : {}),
    };
  };

  const runImport = async () => {
    if (!orgId || !wsId || busy || !hasKey) return;
    setBusy(true);
    setStep(3);
    setError("");
    const byEmail = new Map(existing.filter(l => text(l.email)).map(l => [text(l.email).toLowerCase(), l]));
    const seenEmail = new Set(byEmail.keys());
    const seenUrl = new Set(existing.map(l => normUrl(text(l.linkedinProfileUrl || l.profileUrl))).filter(Boolean));
    const importId = `imp_${Date.now().toString(36)}`;
    const docs: Rec[] = [];
    const updates: Array<{ id: string; patch: Rec }> = [];
    const updateIds = new Set<string>();
    let dupes = 0;
    let invalid = 0;
    data.forEach((r) => {
      const email = val(r, "email").toLowerCase();
      const url = val(r, "linkedin");
      const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : "";
      const validUrl = /linkedin\.com\//i.test(url) ? url : "";
      if (!validEmail && !validUrl) { invalid += 1; return; }
      const existingLead = validEmail ? byEmail.get(validEmail) : undefined;
      if (importMode === "enrich") {
        if (!existingLead) { dupes += 1; return; } // Never create a new contact in enrichment mode.
        const id = text(existingLead.id);
        if (!id || updateIds.has(id)) { dupes += 1; return; }
        const patch = geographyOf(r);
        // Only update location and industry properties when provided and changed.
        const changed = Object.entries(patch).some(([key, value]) => text(existingLead[key]) !== value);
        if (!changed || !Object.keys(patch).length) { dupes += 1; return; }
        updateIds.add(id);
        updates.push({ id, patch: { ...patch, locationEnrichedAt: serverTimestamp() } });
        return;
      }
      if ((validEmail && seenEmail.has(validEmail)) || (validUrl && seenUrl.has(normUrl(validUrl)))) { dupes += 1; return; }
      if (validEmail) seenEmail.add(validEmail);
      if (validUrl) seenUrl.add(normUrl(validUrl));
      const first = val(r, "firstName");
      const last = val(r, "lastName");
      const full = val(r, "fullName") || [first, last].filter(Boolean).join(" ");
      docs.push({
        ...(first ? { firstName: first } : {}),
        ...(last ? { lastName: last } : {}),
        ...(full ? { name: full, fullName: full } : {}),
        ...(validEmail ? { email: validEmail } : {}),
        ...(validUrl ? { linkedinProfileUrl: validUrl } : {}),
        ...(val(r, "company") ? { companyName: val(r, "company") } : {}),
        ...(val(r, "title") ? { jobTitle: val(r, "title"), headline: val(r, "title") } : {}),
        ...geographyOf(r),
        ...(experimentId ? { agentId: experimentId } : {}),
        source: "import",
        importId,
        importListName: listName.trim() || fileName,
        importedByUid: uid || null,
        importedAt: serverTimestamp(),
        createdAt: serverTimestamp(),
      });
    });
    const total = importMode === "enrich" ? updates.length : docs.length;
    setProgress({ done: 0, total });
    try {
      const leadsRef = collection(db, "Organisation", orgId, "WorkSpace", wsId, "Leads");
      for (let i = 0; i < total; i += 400) {
        const batch = writeBatch(db);
        if (importMode === "enrich") {
          // Use Firestore's field/value overload. A generic import patch can contain
          // different optional properties, so passing it as a Record<string, unknown>
          // to the object overload produces TS2345 in strict projects.
          updates.slice(i, i + 400).forEach(({ id, patch }) => {
            const entries = Object.entries(patch);
            if (!entries.length) return;
            const [[firstField, firstValue], ...rest] = entries;
            const otherFields = rest.flatMap(([field, value]) => [field, value]);
            batch.update(doc(leadsRef, id), firstField, firstValue, ...otherFields);
          });
        } else {
          docs.slice(i, i + 400).forEach(d => batch.set(doc(leadsRef), d));
        }
        await batch.commit();
        setProgress({ done: Math.min(total, i + 400), total });
      }
      setResult({ added: total, dupes, invalid });
    } catch (e) {
      console.error("[Bantico People] Import failed:", e);
      setError("The operation stopped part-way. Already completed changes stay in place. You can retry; existing contacts will not be duplicated.");
    } finally {
      setBusy(false);
    }
  };

  const preview = data.slice(0, 3);
  // A list update must be scoped to the list displayed, not another list in the workspace.
  const matchedInCurrentList = targetListName && step === 2 && (map.email ?? -1) >= 0
    ? (() => {
      const allowed = new Set(existing.map((lead) => text(lead.email).toLowerCase()).filter(Boolean));
      return new Set(data.map((row) => val(row, "email").toLowerCase()).filter((email) => allowed.has(email))).size;
    })()
    : 0;
  const close = () => { if (!busy) onClose(); };

  return (
    <>
      <style>{AG_MODAL_CSS + IMPORT_CSS}</style>
      <div className="ag-modal-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
        <div className="ag-modal" role="dialog" aria-modal="true" aria-labelledby="im-title">
          <div className="ag-modal-body">
            <div className="ag-modal-head">
              <div className="ag-steps" aria-hidden="true">
                {[0, 1, 2, 3].map((i) => <span key={i} className={i === step ? "is-active" : i < step ? "is-done" : ""} />)}
              </div>
              <button type="button" className="ag-modal-x" aria-label="Close" onClick={close} disabled={busy}><X size={20} strokeWidth={1.5} /></button>
            </div>

            {step === 0 ? (
              <>
                <h2 id="im-title" className="ag-modal-title">{targetListName ? "Update existing contacts" : "Import people"}</h2>
                <p className="ag-modal-sub">{targetListName ? `Upload a CSV or Excel file to add missing location and industry data to contacts already in “${targetListName}”.` : "Upload a CSV or Excel (.xlsx) contact list, including LinkedIn exports and spreadsheets."}</p>
                <div
                  className={`im-drop${dragging ? " is-drag" : ""}`}
                  onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={(e) => { e.preventDefault(); setDragging(false); const f = e.dataTransfer.files?.[0]; if (f) void readFile(f); }}
                  onClick={() => inputRef.current?.click()}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") inputRef.current?.click(); }}
                >
                  <Upload size={22} strokeWidth={1.6} aria-hidden="true" />
                  <strong>{parsing ? "Reading spreadsheet…" : "Drop your CSV or XLSX here"}</strong>
                  <span>or click to choose a file</span>
                  <input ref={inputRef} type="file" accept=".csv,.tsv,.txt,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void readFile(f); e.target.value = ""; }} />
                </div>
                {error ? <p className="ag-field-error" role="alert">{error}</p> : null}
                <div className="ag-modal-note">
                  <Info size={14} strokeWidth={1.75} aria-hidden="true" />
                  <span>{targetListName ? "Only contacts already in this list are updated, matched by email. No new contacts are created and outreach status is unchanged." : "Each person needs an email or a LinkedIn URL. Existing contacts are skipped when adding a new list."}</span>
                </div>
              </>
            ) : null}

            {step === 1 ? (
              <>
                <h2 id="im-title" className="ag-modal-title">Match your columns</h2>
                <p className="ag-modal-sub">{fileName} · {data.length.toLocaleString("en-US")} rows. We matched what we could; check the rest.</p>
                {sheets.length > 1 ? (
                  <div className="ag-field" style={{ marginTop: 16 }}>
                    <label className="ag-field-label" htmlFor="im-sheet">Worksheet</label>
                    <ImportSelect
                      id="im-sheet"
                      label="Worksheet"
                      value={String(sheetIndex)}
                      options={sheets.map((sheet, index) => ({ value: String(index), label: sheet.name }))}
                      onChange={(next) => {
                        const index = Number(next);
                        if (showSheet(sheets[index])) setSheetIndex(index);
                      }}
                    />
                  </div>
                ) : null}
                <div className="im-map">
                  {IMPORT_FIELDS.map((f) => (
                    <div key={f.key} className="im-mapRow">
                      <span className="ag-field-label">{f.label}{f.key === "email" || f.key === "linkedin" ? <span className="im-or"> *</span> : null}</span>
                      <ImportSelect
                        label={`${f.label} column`}
                        value={String(map[f.key] ?? -1)}
                        options={[
                          { value: "-1", label: "Don’t import" },
                          ...headers.map((h, i) => ({ value: String(i), label: h || `Column ${i + 1}` })),
                        ]}
                        onChange={(next) => setMap((m) => ({ ...m, [f.key]: Number(next) }))}
                      />
                      <span className="im-sample">{preview.map((r) => val(r, f.key)).filter(Boolean)[0] || "–"}</span>
                    </div>
                  ))}
                </div>
                {!hasKey ? <p className="ag-field-error" role="alert">{importMode === "enrich" ? "Match the Email column to update existing contacts." : "Match an Email or LinkedIn URL column."}</p> : null}
              </>
            ) : null}

            {step === 2 ? (
              <>
                <h2 id="im-title" className="ag-modal-title">{targetListName ? "Confirm list update" : "Set up your list"}</h2>
                <p className="ag-modal-sub">{targetListName ? `Only existing contacts in “${targetListName}” will be updated from ${fileName}. No new contacts will be created.` : `${data.length.toLocaleString("en-US")} contacts from ${fileName}. Give this list a name, then choose whether to connect it to an experiment.`}</p>
                {targetListName ? <p className="ag-field-hint" role="status" style={{ marginTop: 12 }}>
                  {matchedInCurrentList.toLocaleString("en-US")} email matches in this list. Other spreadsheet contacts will be ignored.
                  {matchedInCurrentList === 0 ? " Check that the Email column is mapped and that the file contains the same contacts." : ""}
                </p> : null}
                <div className="ag-form" style={{ marginTop: 20 }}>
                  <div className="ag-field">
                    <label className="ag-field-label">What would you like to do?</label>
                    {targetListName ? (
                      <div className="im-modeLocked">Update existing contacts · {targetListName}</div>
                    ) : (
                      <div className="im-modeChoices" role="radiogroup" aria-label="Import mode">
                        <button type="button" role="radio" aria-checked={importMode === "add"} className={`im-modeChoice${importMode === "add" ? " is-active" : ""}`} onClick={() => setImportMode("add")}>Add new contacts</button>
                        <button type="button" role="radio" aria-checked={importMode === "enrich"} className={`im-modeChoice${importMode === "enrich" ? " is-active" : ""}`} onClick={() => setImportMode("enrich")}>Update existing contacts</button>
                      </div>
                    )}
                    <span className="ag-field-hint">Update existing contacts matches by email and fills mapped location/industry fields. It never creates new contacts or changes outreach status.</span>
                  </div>
                  {importMode === "add" ? <>
                  <div className="ag-field">
                    <label className="ag-field-label" htmlFor="im-list">List name</label>
                    <input id="im-list" className="ag-input im-input" value={listName} maxLength={60} onChange={(e) => setListName(e.target.value)} placeholder="e.g. Sue’s LinkedIn connections" />
                  </div>
                  <div className="ag-field">
                    <label className="ag-field-label" htmlFor="im-exp">Add to experiment (optional)</label>
                    <span className="ag-field-hint">Their replies then count toward that experiment. For cold email, pick an experiment with Email turned on.</span>
                    <ImportSelect
                      id="im-exp"
                      label="Add to experiment"
                      value={experimentId}
                      options={[
                        { value: "", label: "Don’t add to an experiment" },
                        ...experiments.map((x) => ({ value: x.id, label: `${x.name}${x.email ? " · Email" : ""}` })),
                      ]}
                      onChange={setExperimentId}
                    />
                  </div>
                  </> : null}
                </div>
              </>
            ) : null}

            {step === 3 ? (
              <>
                <h2 id="im-title" className="ag-modal-title">{result ? "Import finished" : "Importing…"}</h2>
                <p className="ag-modal-sub">{listName || fileName}</p>
                <div className="im-progress" aria-label="Import progress">
                  <span style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : result ? 100 : 4}%` }} />
                </div>
                <p className="im-count">
                  {progress.done.toLocaleString("en-US")} of {progress.total.toLocaleString("en-US")} {importMode === "enrich" ? "updated" : "added"}
                </p>
                {result ? (
                  <div className="ag-review">
                    <div className="ag-review-row"><span>{importMode === "enrich" ? "Updated" : "Added"}</span><strong>{result.added.toLocaleString("en-US")}</strong></div>
                    <div className="ag-review-row"><span>{importMode === "enrich" ? "Unchanged or not found" : "Already in your list"}</span><strong>{result.dupes.toLocaleString("en-US")}</strong></div>
                    <div className="ag-review-row"><span>No email or LinkedIn URL</span><strong>{result.invalid.toLocaleString("en-US")}</strong></div>
                  </div>
                ) : null}
                {error ? <p className="ag-field-error" role="alert">{error}</p> : null}
              </>
            ) : null}
          </div>

          <div className="ag-modal-foot">
            {step === 1 ? (
              <>
                <button type="button" className="ag-btn ag-btn-lg ag-btn-gray" onClick={() => setStep(0)}>Back</button>
                <button type="button" className="ag-btn ag-btn-lg ag-btn-black" disabled={!hasKey} onClick={() => { setError(""); setStep(2); }}>
                  Continue
                </button>
              </>
            ) : step === 2 ? (
              <>
                <button type="button" className="ag-btn ag-btn-lg ag-btn-gray" onClick={() => setStep(1)}>Back</button>
                <button type="button" className="ag-btn ag-btn-lg ag-btn-black" disabled={busy || !hasKey || (Boolean(targetListName) && matchedInCurrentList === 0) || (importMode === "add" && !listName.trim())} onClick={() => void runImport()}>
                  {importMode === "enrich" ? "Update matching contacts" : `Import ${data.length.toLocaleString("en-US")} people`}
                </button>
              </>
            ) : step === 3 ? (
              <button type="button" className="ag-btn ag-btn-lg ag-btn-black im-full" disabled={busy} onClick={close}>{busy ? "Importing…" : "Done"}</button>
            ) : (
              <button type="button" className="ag-btn ag-btn-lg ag-btn-gray im-full" onClick={close}>Cancel</button>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

const IMPORT_CSS = `
.im-modeLocked { padding:10px 12px; background:#f6f6f6; border-radius:6px; font-size:13px; font-weight:500; color:#2a2a2f; }
.im-modeChoices { display:flex; gap:8px; }
.im-modeChoice { flex:1; min-height:36px; padding:7px 10px; border:1px solid #e9e9e9; border-radius:7px; background:#f6f6f6; color:#626266; font:inherit; font-size:13px; cursor:pointer; text-align:center; }
.im-modeChoice.is-active { border-color:#2a2a2f; color:#2a2a2f; background:#f6f6f6; }

.im-drop { display: flex; flex-direction: column; align-items: center; gap: 6px; margin-top: 24px; padding: 36px 20px; border: 1.5px dashed #d9d9d9; border-radius: 16px; background: #fafafa; color: #626266; text-align: center; cursor: pointer; transition: border-color .15s, background .15s; }
.im-drop:hover, .im-drop.is-drag { border-color: #7856FF; background: #f7f5ff; }
.im-drop svg { color: #7856FF; margin-bottom: 4px; }
.im-drop strong { font-size: 15px; font-weight: 600; color: #171717; }
.im-drop span { font-size: 13px; }
.ag-modal:has(.im-selectWrap) { display: flex; flex-direction: column; max-height: calc(100dvh - 48px); }
.ag-modal:has(.im-selectWrap) .ag-modal-body { min-height: 0; flex: 1 1 auto; overflow-y: auto; overscroll-behavior: contain; }
.ag-modal:has(.im-selectWrap) .ag-modal-foot { flex: 0 0 auto; }
.im-map { display: flex; flex-direction: column; gap: 8px; margin-top: 20px; }
.im-mapRow { display: grid; grid-template-columns: 120px 1fr 1fr; align-items: center; gap: 12px; }
.im-or { color: #cb2a2f; }
.im-selectWrap { width: 100%; min-width: 0; }
.im-selectBtn { display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; height: 40px; min-width: 0; padding: 0 12px; border: 1px solid #e5e5e5; border-radius: 10px; background: #fff; color: #2a2a2f; text-align: left; font: inherit; font-size: 13px; cursor: pointer; transition: border-color .12s, box-shadow .12s; }
.im-selectBtn:hover { border-color: #c9c9cf; }
.im-selectBtn:focus-visible, .im-selectBtn.is-open { outline: none; border-color: #7856FF; box-shadow: 0 0 0 2px rgba(120,86,255,.10); }
.im-selectValue { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.im-selectChevron { flex: none; color: #777780; transition: transform .15s; }
.im-selectChevron.is-open { transform: rotate(180deg); color: #7856FF; }
.im-selectMenu { position: relative; width: 100%; max-height: 180px; margin-top: 5px; overflow-y: auto; overflow-x: hidden; overscroll-behavior: contain; box-sizing: border-box; padding: 6px; border: 1px solid #dedee2; border-radius: 10px; background: #fff !important; color: #2a2a2f; box-shadow: 0 4px 10px rgba(55,56,60,.16), 0 0 2px rgba(55,56,60,.48); scrollbar-width: thin; color-scheme: light; }
.im-selectOption { display: flex; justify-content: space-between; align-items: center; gap: 8px; width: 100%; min-height: 38px; padding: 8px 10px; border: 0; border-radius: 6px; background: #fff; color: #2a2a2f; font: inherit; font-size: 13px; line-height: 18px; text-align: left; cursor: pointer; }
.im-selectOption span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.im-selectOption svg { flex: none; color: #7856FF; }
.im-selectOption:hover, .im-selectOption.is-active { background: #f6f3ff; }
.im-selectOption.is-selected { color: #4f44e0; font-weight: 500; }
.im-sample { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; color: #8f8f8f; }
.im-input { height: 40px; min-height: 40px; border: 1px solid #e5e5e5; box-shadow: none; }
.im-input:focus { border-color: #171717; box-shadow: inset 0 0 0 1px #171717; }
.im-progress { height: 8px; margin-top: 24px; border-radius: 999px; background: #f0f0f0; overflow: hidden; }
.im-progress span { display: block; height: 100%; border-radius: 999px; background: #7856FF; transition: width .3s; }
.im-count { margin: 10px 0 0; font-size: 13px; color: #666; }
.ag-modal-foot .im-full { grid-column: 1 / -1; }
@media (max-width: 640px) { .im-mapRow { grid-template-columns: 1fr; gap: 4px; } }
`;


