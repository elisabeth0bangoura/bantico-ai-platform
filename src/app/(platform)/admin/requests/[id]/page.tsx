"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import { ArrowLeft, Check, RefreshCw, X } from "lucide-react";
import { httpsCallable } from "firebase/functions";
import { functions as defaultFunctions } from "@/lib/firebaseClient";
import { useWorkspace } from "../../../WorkspaceContext";

/**
 * Approval page for a change a customer asked for by email.
 * The email links here as /requests/{id}?o={organisationId}&w={workspaceId}.
 * Reads and decides through getCustomerSupportRequest / decideCustomerSupportRequest;
 * CustomerSupportRequests has no client rules.
 */

type Proposal = {
  kind?: "new_test" | "resume";
  name?: string;
  baseTestId?: string;
  baseTestName?: string;
};
type SupportRequest = {
  status: string;
  from: string;
  subject: string;
  summary: string;
  body: string;
  proposal: Proposal | null;
  proposalLines: string[];
  expiresAtMs: number;
  createdAtMs: number;
  appliedTestId: string;
  answer?: string;
  intent?: string;
};
type Ids = { organisationId: string; workspaceId: string; requestId: string };

const STATUS: Record<string, { label: string; tone: string }> = {
  proposed: { label: "Waiting for approval", tone: "live" },
  approved: { label: "Approved", tone: "kept" },
  answered: { label: "Answered", tone: "kept" },
  applied: { label: "Done", tone: "kept" },
  rejected: { label: "Rejected", tone: "stopped" },
  expired: { label: "Expired", tone: "muted" },
  failed: { label: "Couldn’t apply", tone: "stopped" },
  escalated: { label: "With our team", tone: "muted" },
};

const fmt = (ms: number) =>
  ms ? new Date(ms).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "–";

function errorText(error: unknown) {
  const e = error as { code?: string; message?: string };
  if (e?.code === "functions/permission-denied") return "You can’t approve changes for this account. Sign in with the account that owns it.";
  if (e?.code === "functions/unauthenticated") return "Sign in to see this request.";
  if (e?.code === "functions/not-found") return "This request no longer exists.";
  return e?.message || "Something went wrong. Try again.";
}

/** One line of describeProposal(): "Roles: a, b -> c, d" becomes a before/after row. */
function ChangeLine({ line }: { line: string }) {
  const quoted = line.match(/^([^:\n]+):\n"([\s\S]*)"$/);
  if (quoted) {
    return (
      <li className="rq-change">
        <span className="rq-k">{quoted[1]}</span>
        <p className="rq-quote">{quoted[2]}</p>
      </li>
    );
  }
  // Older requests use "->", newer ones "→".
  const diff = line.match(/^([^:]+):\s(.*)\s(?:->|→)\s(.*)$/);
  if (diff) {
    return (
      <li className="rq-change">
        <span className="rq-k">{diff[1]}</span>
        <span className="rq-diff">
          {diff[2] && diff[2] !== "none" ? <span className="rq-before">{diff[2]}</span> : null}
          <span className="rq-after">{diff[3]}</span>
        </span>
      </li>
    );
  }
  const kv = line.match(/^(Roles|Industries|Locations|Exclude|Company size):\s(.*)$/);
  if (kv) {
    return (
      <li className="rq-change">
        <span className="rq-k">{kv[1]}</span>
        <span className="rq-after">{kv[2]}</span>
      </li>
    );
  }
  return <li className="rq-change rq-note">{line}</li>;
}

export default function SupportRequestPage() {
  const params = useParams();
  const pathname = usePathname() || "";
  const linkTo = (path: string) => (pathname.startsWith("/admin") ? `/admin${path}` : path);
  const { organisationId, workspaceId } = useWorkspace();
  const requestId = String((params as { id?: string })?.id || "");

  // The email link carries the account; fall back to the open workspace.
  const [ids, setIds] = useState<Ids | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const o = q.get("o") || (typeof organisationId === "string" ? organisationId : "");
    const w = q.get("w") || (typeof workspaceId === "string" ? workspaceId : "");
    if (o && w && requestId) setIds({ organisationId: o, workspaceId: w, requestId });
  }, [organisationId, workspaceId, requestId]);

  const [req, setReq] = useState<SupportRequest | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState<"" | "approve" | "reject">("");
  const [actionError, setActionError] = useState("");

  const load = useCallback(async () => {
    if (!ids) return;
    setLoading(true);
    setLoadError("");
    try {
      const res = await httpsCallable<Ids, SupportRequest>(defaultFunctions, "getCustomerSupportRequest")(ids);
      setReq(res.data);
    } catch (error) {
      setLoadError(errorText(error));
    } finally {
      setLoading(false);
    }
  }, [ids]);
  useEffect(() => { void load(); }, [load]);

  const decide = async (decision: "approve" | "reject") => {
    if (!ids || busy) return;
    setBusy(decision);
    setActionError("");
    try {
      const res = await httpsCallable<Ids & { decision: string }, { success: boolean; status: string }>(
        defaultFunctions, "decideCustomerSupportRequest",
      )({ ...ids, decision });
      if (!res.data.success && res.data.status === "expired") setActionError("This request expired. Ask for the change again by email.");
      await load();
    } catch (error) {
      setActionError(errorText(error));
      await load();
    } finally {
      setBusy("");
    }
  };

  const back = (
    <Link href={linkTo("/requests")} className="td-round" aria-label="Back to Requests" title="Back to Requests"><ArrowLeft size={16} /></Link>
  );

  if (!ids || loading || loadError || !req) {
    return (
      <main className="td-page">
        <style>{CSS}</style>
        <div className="td-shell">
          <div className="td-bar"><div className="td-crumbs">{back}<span>Request</span></div></div>
          <section className="td-card td-pad">
            {!ids ? "This link is missing the account. Open it from the email again." : loading ? "Loading request…" : loadError || "This request no longer exists."}
          </section>
        </div>
      </main>
    );
  }

  const p = req.proposal || {};
  const expired = req.status === "proposed" && req.expiresAtMs > 0 && req.expiresAtMs < Date.now();
  const status = STATUS[expired ? "expired" : req.status] || { label: req.status || "Received", tone: "muted" };
  const open = req.status === "proposed" && !expired;
  const title = !req.proposal && req.subject ? req.subject : p.kind === "resume" ? `Start “${p.baseTestName || "test"}” again` : p.name ? `New test: ${p.name}` : req.subject || "Request";
  const changes = req.proposalLines.filter((l) => !/^Start a new test:|^Start ".*" again\.$|will be paused\. Its results stay/.test(l));

  return (
    <main className="td-page">
      <style>{CSS}</style>
      <div className="td-shell">
        <div className="td-bar">
          <div className="td-crumbs">
            {back}
            <Link href={linkTo("/requests")} className="td-crumb">Requests</Link>
            <span className="td-slash">/</span>
            <span className="td-crumbNow" title={title}>{title}</span>
          </div>
          <div className="td-actions">
            <button type="button" className="td-round" onClick={() => void load()} aria-label="Refresh" title="Refresh">
              <RefreshCw size={15} strokeWidth={1.8} />
            </button>
            {open ? (
              <>
                <button type="button" className="td-btn" disabled={!!busy} onClick={() => void decide("reject")}>
                  <X size={14} /> {busy === "reject" ? "Rejecting…" : "Reject"}
                </button>
                <button type="button" className="td-btn td-primary" disabled={!!busy} onClick={() => void decide("approve")}>
                  <Check size={14} /> {busy === "approve" ? "Starting…" : p.kind === "resume" ? "Approve and restart" : "Approve and start"}
                </button>
              </>
            ) : req.appliedTestId ? (
              <Link href={linkTo(`/reports/${req.appliedTestId}`)} className="td-btn td-primary">Open test</Link>
            ) : null}
          </div>
        </div>

        {actionError ? <p className="td-err" role="alert">{actionError}</p> : null}

        <section className="td-card">
          <div className="td-cardHead">Request</div>
          <div className="td-details">
            <div className="td-preview" aria-label="Their email">
              <div className="td-msg">
                <span className="td-msgLabel">{req.subject || "No subject"}<span> · from {req.from}</span></span>
                <p className="td-msgText">{req.body || req.summary || "–"}</p>
              </div>
            </div>
            <div className="td-meta">
              <div className="td-metaGrid">
                <div><span className="td-k">Status</span><span className="td-v"><span className={`td-dot is-${status.tone}`} />{status.label}</span></div>
                <div><span className="td-k">Received</span><span className="td-v">{fmt(req.createdAtMs)}</span></div>
                {req.status === "proposed" ? <div><span className="td-k">{open ? "Expires" : "Expired"}</span><span className="td-v">{fmt(req.expiresAtMs)}</span></div> : null}
                <div><span className="td-k">Asked by</span><span className="td-v rq-ellipsis" title={req.from}>{req.from || "–"}</span></div>
              </div>

              {req.summary ? (
                <div className="td-block"><span className="td-k">They want</span><p className="td-why">{req.summary}</p></div>
              ) : null}

              {req.answer ? (
                <div className="td-block">
                  <span className="td-k">Our answer</span>
                  <p className="rq-quote">{req.answer}</p>
                </div>
              ) : null}

              {req.answer && !req.proposal ? null : <div className="td-block">
                <span className="td-k">What changes</span>
                {changes.length ? (
                  <ul className="rq-changes">{changes.map((l, i) => <ChangeLine key={i} line={l} />)}</ul>
                ) : (
                  <p className="td-why is-empty">{p.kind === "resume" ? "Outreach restarts with the same audience and messages." : "Nothing to change."}</p>
                )}
              </div>}

              {p.baseTestId ? (
                <div className="td-block">
                  <span className="td-k">Compared with</span>
                  <div className="td-diff">
                    <Link href={linkTo(`/reports/${p.baseTestId}`)} className="td-diffName">{p.baseTestName || "Previous test"}</Link>
                    <span className="td-dim">{p.kind === "resume" ? "restarts" : "is paused, results stay in GTM History"}</span>
                  </div>
                </div>
              ) : null}
            </div>
          </div>
          <p className="td-importNote">
            {open
              ? "Approving starts it right away. Nothing changes until you approve."
              : req.status === "answered"
                ? "Answered from your account data. Nothing was changed."
                : req.status === "applied"
                ? "Applied. They got a confirmation email."
                : req.status === "rejected"
                  ? "Rejected. Nothing was changed."
                  : req.status === "failed"
                    ? "This couldn’t be applied. Our team has been notified."
                    : expired || req.status === "expired"
                      ? "Requests expire after 7 days. Nothing was changed."
                      : "Nothing to approve here."}
          </p>
        </section>
      </div>
    </main>
  );
}

const CSS = `
.td-page{background:#fff!important;color:#2a2a2f;min-height:100%}
.td-page *{box-sizing:border-box}
.td-shell{width:100%;padding:28px 32px 64px;display:flex;flex-direction:column;gap:20px}
.td-bar{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
.td-crumbs{display:flex;align-items:center;gap:10px;min-width:0;font-size:14px}
.td-crumb{color:#8f8f91;text-decoration:none;white-space:nowrap}.td-crumb:hover{color:#2a2a2f}
.td-slash{color:#d0d0d3}
.td-crumbNow{font-weight:600;color:#2a2a2f;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:520px}
.td-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.td-round{width:34px;height:34px;flex:none;display:grid;place-items:center;border:0;border-radius:8px;background:#f6f6f6;color:#626266;cursor:pointer;text-decoration:none}
.td-round:hover{background:#ececec;color:#2a2a2f}
.td-btn{display:inline-flex;align-items:center;gap:6px;height:34px;padding:0 12px;border:0;border-radius:8px;background:#f6f6f6;color:#2a2a2f;font:inherit;font-size:13px;font-weight:500;text-decoration:none;cursor:pointer;white-space:nowrap}
.td-btn:hover{background:#ececec}.td-btn:disabled{opacity:.55;cursor:default}
.td-primary{background:#7856FF;color:#fff}.td-primary:hover{background:#6845f0}
.td-card{border:1px solid #e9e9e9;border-radius:12px;background:#fff;overflow:hidden}
.td-pad{padding:20px;font-size:14px;color:#626266}
.td-cardHead{padding:16px 20px;border-bottom:1px solid #f0f0f0;font-size:14px;font-weight:600}
.td-details{display:grid;grid-template-columns:minmax(260px,380px) minmax(0,1fr);gap:28px;padding:20px}
.td-preview{display:flex;flex-direction:column;padding:4px 16px;border-radius:10px;background:#fafafa;align-self:start;max-height:440px;overflow:auto}
.td-msg{display:flex;flex-direction:column;gap:5px;padding:12px 0}
.td-msgLabel{font-size:11px;font-weight:500;color:#8f8f91}.td-msgLabel span{font-weight:400}
.td-msgText{margin:0;font-size:13px;line-height:19px;color:#2a2a2f;white-space:pre-wrap;overflow-wrap:anywhere}
.td-meta{display:flex;flex-direction:column;gap:18px;min-width:0}
.td-metaGrid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:16px}
.td-metaGrid>div,.td-block{display:flex;flex-direction:column;gap:5px;min-width:0}
.td-k{font-size:12px;color:#8f8f91}
.td-v{display:inline-flex;align-items:center;gap:6px;font-size:14px;color:#2a2a2f;min-width:0}
.rq-ellipsis{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.td-dim{color:#8f8f91;font-size:12px}
.td-dot{width:8px;height:8px;border-radius:50%;background:#c9c9cc;flex:none}
.td-dot.is-live{background:#7856FF}.td-dot.is-kept{background:#3fb57e}.td-dot.is-stopped{background:#FF7557}
.td-why{margin:0;font-size:14px;line-height:20px;color:#2a2a2f}
.td-why.is-empty{color:#8f8f91}
.td-diff{display:flex;align-items:center;flex-wrap:wrap;gap:8px}
.td-diffName{font-size:13px;font-weight:500;color:#2a2a2f;text-decoration:none}.td-diffName:hover{color:#7856FF}
.td-importNote{margin:0;padding:14px 20px;border-top:1px solid #f0f0f0;background:#fafafa;font-size:13px;color:#8f8f91}
.td-err{margin:0;font-size:13px;color:#bc452d}
.rq-changes{margin:0;padding:0;list-style:none;display:flex;flex-direction:column}
.rq-change{display:grid;grid-template-columns:120px minmax(0,1fr);gap:12px;padding:9px 0;font-size:13px;line-height:19px}
.rq-change+.rq-change{border-top:1px solid #f4f4f4}
.rq-note{display:block;color:#626266}
.rq-k{color:#8f8f91}
.rq-diff{display:flex;flex-wrap:wrap;align-items:center;gap:6px}
.rq-before{color:#8f8f91;text-decoration:line-through}
.rq-before::after{content:"→";display:inline-block;margin-left:6px;color:#c9c9cc;text-decoration:none}
.rq-after{color:#2a2a2f;font-weight:500}
.rq-quote{margin:0;padding:10px 12px;font-size:14px;line-height:20px;border-radius:8px;background:#fafafa;white-space:pre-wrap;overflow-wrap:anywhere;color:#2a2a2f}
@media(max-width:980px){.td-details{grid-template-columns:1fr}.td-metaGrid{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:640px){.td-shell{padding:16px 16px 48px}.td-crumbNow{max-width:200px}.td-crumb,.td-slash{display:none}.rq-change{grid-template-columns:1fr;gap:2px}}
`;