"use client";

import React, { useEffect, useMemo, useState } from "react";
import { Calendar, HelpCircle } from "lucide-react";
import { doc, onSnapshot, setDoc } from "firebase/firestore";
import { onAuthStateChanged } from "firebase/auth";
import { db, auth } from "@/lib/firebaseClient";

// ----------------------
// Firestore schema (YOUR ACTUAL ONE)
// /google_oauth/${uid}
// ----------------------
type TokenBlock = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number; // seconds
  obtainedAt?: number; // epoch ms (optional)
  updatedAt?: number; // epoch ms
  scope?: string;
  token_type?: string;
  id_token?: string;
  email?: string;

  // extra fields you store
  flow?: string; // "calendar"
  uid?: string;
  calendarDisconnectedAt?: number;
};

type GoogleIntegrationDoc = {
  calendar?: TokenBlock | null;
};

function formatDate(ms?: number) {
  if (!ms || !Number.isFinite(ms)) return "";
  try {
    return new Date(ms).toLocaleDateString(undefined, {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
  } catch {
    return "";
  }
}

function decodeEmailFromIdToken(idToken?: string) {
  try {
    if (!idToken) return "";
    const parts = idToken.split(".");
    if (parts.length < 2) return "";
    const payload = JSON.parse(
      decodeURIComponent(
        atob(parts[1].replace(/-/g, "+").replace(/_/g, "/"))
          .split("")
          .map((c) => "%" + ("00" + c.charCodeAt(0).toString(16)).slice(-2))
          .join("")
      )
    );
    return String(payload?.email || "");
  } catch {
    return "";
  }
}

// ----------------------
// UI atoms (Fyxer-ish)
// ----------------------
function Chip({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center rounded-full border border-zinc-200 bg-zinc-50 px-2 py-0.5 text-[11px] font-medium text-zinc-700">
      {children}
    </span>
  );
}

function Card({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`rounded-2xl border border-zinc-200 bg-white ${className}`}>
      {children}
    </div>
  );
}

function Button({
  children,
  onClick,
  disabled,
  variant = "outline",
}: {
  children: React.ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  variant?: "outline";
}) {
  const cls =
    variant === "outline"
      ? "bg-white text-zinc-900 hover:bg-zinc-50 border-zinc-200"
      : "bg-white text-zinc-900 hover:bg-zinc-50 border-zinc-200";

  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={`inline-flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${cls}`}
    >
      {children}
    </button>
  );
}

function CardHeader({
  icon,
  title,
  statusText,
  rightButton,
  badge,
}: {
  icon: React.ReactNode;
  title: string;
  statusText?: string;
  badge?: React.ReactNode;
  rightButton?: React.ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-4 p-4">
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-zinc-200 bg-white">
          {icon}
        </div>
        <div>
          <div className="flex items-center gap-2">
            <div className="text-sm font-semibold text-zinc-900">{title}</div>
            {badge ? badge : null}
          </div>
          {statusText ? (
            <div className="mt-1 text-xs text-zinc-500">{statusText}</div>
          ) : null}
        </div>
      </div>
      <div className="shrink-0">{rightButton}</div>
    </div>
  );
}

function ConnectedAccountRow({
  email,
  connectedLabel,
  onRemove,
  removing,
}: {
  email: string;
  connectedLabel?: string;
  onRemove?: () => void;
  removing?: boolean;
}) {
  return (
    <div className="mx-4 mb-4 rounded-xl border border-zinc-200 bg-white p-3">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="truncate text-sm font-medium text-zinc-900">
            {email}
          </div>
          {connectedLabel ? (
            <div className="mt-1 text-xs text-zinc-500">{connectedLabel}</div>
          ) : null}
        </div>

        <button
          onClick={onRemove}
          disabled={removing}
          className="text-sm font-medium text-rose-600 hover:text-rose-700 disabled:opacity-50"
        >
          Remove
        </button>
      </div>
    </div>
  );
}

function SectionHeader({
  title,
  subtitle,
}: {
  title: string;
  subtitle: string;
}) {
  return (
    <div className="mb-3">
      <div className="flex items-center gap-2">
        <h2 className="text-sm font-semibold text-zinc-900">{title}</h2>
        <HelpCircle className="h-4 w-4 text-zinc-400" />
      </div>
      <p className="mt-1 text-xs text-zinc-500">{subtitle}</p>
    </div>
  );
}

// ----------------------
// Page (CALENDAR ONLY)
// ----------------------
export default function Integrations() {
  const [uid, setUid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // keep your existing shape: { calendar: TokenBlock }
  const [googleDoc, setGoogleDoc] = useState<GoogleIntegrationDoc | null>(null);

  // auth
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => setUid(u?.uid || null));
    return () => unsub();
  }, []);

  // ✅ listen to /google_oauth/${uid} (YOUR REAL PATH)
  useEffect(() => {
    if (!uid) {
      setGoogleDoc(null);
      return;
    }

    const ref = doc(db, "google_oauth", uid);

    const unsub = onSnapshot(ref, (snap) => {
      if (!snap.exists()) {
        setGoogleDoc(null);
        return;
      }

      const data = snap.data() as TokenBlock;

      // optional: only treat it as connected if it’s the calendar flow
      if (data.flow && data.flow !== "calendar") {
        setGoogleDoc(null);
        return;
      }

      setGoogleDoc({ calendar: data });
    });

    return () => unsub();
  }, [uid]);

  // ✅ connected if refresh_token exists (or access_token as fallback)
  const calendarConnected = !!(
    googleDoc?.calendar?.refresh_token || googleDoc?.calendar?.access_token
  );

  const calendarEmail =
    googleDoc?.calendar?.email ||
    decodeEmailFromIdToken(googleDoc?.calendar?.id_token) ||
    "Google account";

  const calendarConnectedAt = useMemo(() => {
    const t = googleDoc?.calendar?.updatedAt || googleDoc?.calendar?.obtainedAt;
    const nice = formatDate(t);
    return nice ? `Connected ${nice}` : "";
  }, [googleDoc]);

  function connectGoogleCalendar() {
    if (!uid) return;
    setBusy(true);
    // redirect
    window.location.href = `/api/oauth/google/start?flow=calendar`;
  }

  async function removeCalendar() {
    if (!uid) return;
    setBusy(true);
    try {
      // ✅ clear the ACTUAL doc you’re using
      await setDoc(
        doc(db, "google_oauth", uid),
        {
          access_token: null,
          refresh_token: null,
          expires_in: null,
          scope: null,
          token_type: null,
          id_token: null,
          email: null,
          flow: "calendar",
          calendarDisconnectedAt: Date.now(),
          updatedAt: Date.now(),
        },
        { merge: true }
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-[920px] px-2 pb-12">
      <section className="mt-2">
        <SectionHeader
          title="Calendar"
          subtitle="Connect your calendar so we can check availability automatically."
        />

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <Card>
            <CardHeader
              icon={<Calendar className="h-5 w-5 text-zinc-900" />}
              title="Google Calendar"
              statusText={calendarConnected ? "" : "Not connected"}
              badge={calendarConnected ? <Chip>1 connected</Chip> : null}
              rightButton={
                <Button onClick={connectGoogleCalendar} disabled={busy || !uid}>
                  {calendarConnected ? "Connected" : "Connect"}
                </Button>
              }
            />

            {calendarConnected ? (
              <ConnectedAccountRow
                email={calendarEmail}
                connectedLabel={calendarConnectedAt || "Connected"}
                onRemove={removeCalendar}
                removing={busy}
              />
            ) : (
              <div className="px-4 pb-4 text-xs text-zinc-600">
                Connect Google Calendar to read busy/free slots. (We only read
                availability.)
              </div>
            )}
          </Card>
        </div>
      </section>
    </div>
  );
}
