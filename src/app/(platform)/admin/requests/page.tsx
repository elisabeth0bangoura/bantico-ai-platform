"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { httpsCallable } from "firebase/functions";
import { functions as defaultFunctions } from "@/lib/firebaseClient";
import { useWorkspace } from "../..//WorkspaceContext";

/**
 * Requests: every email a customer sent to support, newest first.
 * Changes they asked for wait here for approval; questions show what we answered.
 */

type Row = {
  id: string;
  status: string;
  from: string;
  subject: string;
  summary: string;
  intent: string;
  proposalName: string;
  createdAtMs: number;
  appliedTestId: string;
};
type ListResult = { canApprove: boolean; openCount: number; requests: Row[] };

const STATUS: Record<string, { label: string; tone: string }> = {
  proposed: { label: "Waiting for approval", tone: "live" },
  approved: { label: "Approved", tone: "kept" },
  applied: { label: "Done", tone: "kept" },
  answered: { label: "Answered", tone: "kept" },
  rejected: { label: "Rejected", tone: "stopped" },
  failed: { label: "Couldn’t apply", tone: "stopped" },
  expired: { label: "Expired", tone: "muted" },
  escalated: { label: "With our team", tone: "muted" },
  closed: { label: "Closed", tone: "muted" },
  received: { label: "Received", tone: "muted" },
  matched: { label: "Received", tone: "muted" },
};

const KIND: Record<string, string> = {
  question: "Question",
  pause: "Pause",
  resume: "Restart",
  change_audience: "New audience",
  change_message: "New message",
  new_test: "New test",
  human: "For our team",
  not_a_request: "Other",
};

function when(ms: number) {
  if (!ms) return "–";
  const diff = Date.now() - ms;
  if (diff < 60_000) return "just now";
  if (diff < 3_600_000) return `${Math.round(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.round(diff / 3_600_000)}h ago`;
  return new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

export default function RequestsPage() {
  const router = useRouter();
  const pathname = usePathname() || "";
  const linkTo = (path: string) => (pathname.startsWith("/admin") ? `/admin${path}` : path);
  const { organisationId, workspaceId } = useWorkspace();
  const o = typeof organisationId === "string" ? organisationId : "";
  const w = typeof workspaceId === "string" ? workspaceId : "";

  const [data, setData] = useState<ListResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<"all" | "open">("all");

  const load = useCallback(async () => {
    if (!o || !w) return;
    setLoading(true);
    setError("");
    try {
      const res = await httpsCallable<{ organisationId: string; workspaceId: string }, ListResult>(
        defaultFunctions, "listCustomerSupportRequests",
      )({ organisationId: o, workspaceId: w });
      setData(res.data);
    } catch (e) {
      setError((e as { message?: string })?.message || "Couldn’t load requests.");
    } finally {
      setLoading(false);
    }
  }, [o, w]);
  useEffect(() => { void load(); }, [load]);

  const hrefOf = (r: Row) => `${linkTo(`/requests/${encodeURIComponent(r.id)}`)}?o=${encodeURIComponent(o)}&w=${encodeURIComponent(w)}`;
  const all = data?.requests || [];
  const rows = filter === "open" ? all.filter((r) => r.status === "proposed") : all;

  return (
    <main className="rl-page">
      <style>{CSS}</style>
      <div className="rl-shell">
        <header className="rl-head">
          <div>
            <h1>Requests</h1>
            <p>Emails from your team to support. Changes wait here until someone approves them.</p>
          </div>
          <button type="button" className="rl-round" onClick={() => void load()} aria-label="Refresh" title="Refresh">
            <RefreshCw size={15} strokeWidth={1.8} className={loading ? "rl-spin" : ""} />
          </button>
        </header>

        <div className="rl-seg" role="tablist">
          <button type="button" role="tab" aria-selected={filter === "all"} className={filter === "all" ? "is-on" : ""} onClick={() => setFilter("all")}>
            All <span>{all.length}</span>
          </button>
          <button type="button" role="tab" aria-selected={filter === "open"} className={filter === "open" ? "is-on" : ""} onClick={() => setFilter("open")}>
            Waiting for approval <span>{data?.openCount || 0}</span>
          </button>
        </div>

        <section className="rl-card">
          {error ? (
            <p className="rl-empty">{error}</p>
          ) : loading && !data ? (
            <p className="rl-empty">Loading requests…</p>
          ) : data && !data.canApprove ? (
            <p className="rl-empty">Only owners and managers of this account can see requests.</p>
          ) : !rows.length ? (
            <p className="rl-empty">
              {filter === "open" ? "Nothing waiting for approval." : "No requests yet. When someone emails support, it shows up here."}
            </p>
          ) : (
            <ul className="rl-list">
              {rows.map((r) => {
                const s = STATUS[r.status] || { label: r.status || "Received", tone: "muted" };
                return (
                  <li
                    key={r.id}
                    role="link"
                    tabIndex={0}
                    className="rl-row"
                    onClick={() => router.push(hrefOf(r))}
                    onKeyDown={(e) => { if (e.key === "Enter") router.push(hrefOf(r)); }}
                  >
                    <div className="rl-main">
                      <Link href={hrefOf(r)} className="rl-title" onClick={(e) => e.stopPropagation()}>
                        {r.proposalName || r.subject || "No subject"}
                      </Link>
                      <span className="rl-sub">{r.summary || r.subject}</span>
                    </div>
                    <span className="rl-kind">{KIND[r.intent] || "Email"}</span>
                    <span className="rl-status"><span className={`rl-dot is-${s.tone}`} />{s.label}</span>
                    <span className="rl-from" title={r.from}>{r.from}</span>
                    <span className="rl-when">{when(r.createdAtMs)}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </main>
  );
}

const CSS = `
.rl-page{background:#fff;color:#2a2a2f;min-height:100%}
.rl-page *{box-sizing:border-box}
.rl-shell{width:100%;padding:28px 32px 64px;display:flex;flex-direction:column;gap:16px}
.rl-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px}
.rl-head h1{margin:0;font-size:24px;font-weight:600;letter-spacing:-.3px}
.rl-head p{margin:4px 0 0;font-size:14px;color:#8f8f91}
.rl-round{width:34px;height:34px;flex:none;display:grid;place-items:center;border:0;border-radius:8px;background:#f6f6f6;color:#626266;cursor:pointer}
.rl-round:hover{background:#ececec;color:#2a2a2f}
.rl-spin{animation:rlspin 1s linear infinite}@keyframes rlspin{to{transform:rotate(360deg)}}
.rl-seg{display:inline-flex;align-self:flex-start;gap:2px;padding:3px;border-radius:8px;background:#f6f6f6}
.rl-seg button{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 12px;border:0;border-radius:6px;background:transparent;color:#626266;font:inherit;font-size:13px;font-weight:500;cursor:pointer}
.rl-seg button span{color:#8f8f91;font-variant-numeric:tabular-nums}
.rl-seg button.is-on{background:#fff;color:#2a2a2f;box-shadow:0 1px 2px #0000000f}
.rl-card{border:1px solid #e9e9e9;border-radius:12px;background:#fff;overflow:hidden}
.rl-empty{margin:0;padding:28px 20px;font-size:14px;color:#8f8f91;text-align:center}
.rl-list{margin:0;padding:0;list-style:none}
.rl-row{display:grid;grid-template-columns:minmax(0,2.4fr) 120px 180px minmax(0,1.2fr) 80px;gap:16px;align-items:center;min-height:64px;padding:10px 20px;cursor:pointer;font-size:13px}
.rl-row+.rl-row{border-top:1px solid #f0f0f0}
.rl-row:hover{background:#fafafa}
.rl-row:focus{outline:none}.rl-row:focus-visible{outline:2px solid #7856FF;outline-offset:-2px}
.rl-main{display:flex;flex-direction:column;gap:2px;min-width:0}
.rl-title{font-size:14px;font-weight:500;color:#2a2a2f;text-decoration:none;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.rl-title:hover{color:#7856FF}
.rl-sub{color:#8f8f91;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.rl-kind{justify-self:start;display:inline-flex;align-items:center;height:22px;padding:0 8px;border-radius:4px;background:#f6f6f6;color:#626266;font-size:12px;font-weight:500;white-space:nowrap}
.rl-status{display:inline-flex;align-items:center;gap:6px;white-space:nowrap}
.rl-dot{width:8px;height:8px;border-radius:50%;background:#c9c9cc;flex:none}
.rl-dot.is-live{background:#7856FF}.rl-dot.is-kept{background:#3fb57e}.rl-dot.is-stopped{background:#FF7557}
.rl-from{color:#626266;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.rl-when{color:#8f8f91;text-align:right;white-space:nowrap}
@media(max-width:900px){.rl-row{grid-template-columns:minmax(0,1fr) auto;gap:4px 12px}.rl-kind,.rl-from{display:none}.rl-when{grid-column:2;grid-row:1}.rl-status{grid-column:1}}
@media(max-width:640px){.rl-shell{padding:16px 16px 48px}.rl-row{padding:10px 14px}}
`;