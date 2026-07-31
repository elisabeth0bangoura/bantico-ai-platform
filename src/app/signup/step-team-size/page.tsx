"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { getAuth, onAuthStateChanged, type User } from "firebase/auth";
import { doc, serverTimestamp, setDoc } from "firebase/firestore";
import { app, db } from "../../../lib/firebaseClient";

type StepTeamSizeProps = {
  onBack: () => void;
  onContinue: () => void;
};

type BanticoTrackerWindow = Window & {
  bantico?: {
    track?: (event: string, payload?: Record<string, unknown>) => void;
  };
};

function trackBanticoEvent(event: string, payload?: Record<string, unknown>) {
  if (typeof window === "undefined") return;
  const w = window as BanticoTrackerWindow;
  w.bantico?.track?.(event, payload);
}

const TEAM_SIZES = [
  { label: "Just me", value: "1" },
  { label: "2–5", value: "2-5" },
  { label: "6–20", value: "6-20" },
  { label: "20+", value: "20+" },
];

function clamp(n: number, min: number, max: number) {
  return Math.max(min, Math.min(max, n));
}

function ArrowLeftIcon() {
  return (
    <svg viewBox="0 0 256 256" fill="currentColor" className="h-3 w-3" aria-hidden="true">
      <path d="M228,128a12,12,0,0,1-12,12H69l51.52,51.51a12,12,0,0,1-17,17l-72-72a12,12,0,0,1,0-17l72-72a12,12,0,0,1,17,17L69,116H216A12,12,0,0,1,228,128Z" />
    </svg>
  );
}

export default function StepTeamSize({ onBack, onContinue }: StepTeamSizeProps) {
  const [user, setUser] = useState<User | null>(null);
  const [idx, setIdx] = useState(0);
  const [dragP, setDragP] = useState<number | null>(null);
  const [railWidth, setRailWidth] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const railRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const lastPRef = useRef(0);
  const lockedStepRef = useRef<number | null>(null);

  useEffect(() => {
    const auth = getAuth(app);
    const unsub = onAuthStateChanged(auth, (u) => setUser(u));
    return () => unsub();
  }, []);

  useEffect(() => {
    const el = railRef.current;
    if (!el) return;
    const update = () => setRailWidth(el.getBoundingClientRect().width);
    update();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : null;
    ro?.observe(el);
    window.addEventListener("resize", update);
    return () => { ro?.disconnect(); window.removeEventListener("resize", update); };
  }, []);

  const KNOB = 40;
  const GAP = 8;
  const DOT = 8;
  const MAGNET_PX = 18;
  const RELEASE_PX = 26;

  const railW = Math.max(railWidth || 240, KNOB * 2 + GAP * 2);
  const START_X = KNOB + GAP;
  const END_X = Math.max(START_X, railW - KNOB);
  const TRAVEL = Math.max(1, END_X - START_X);

  const safeIdx = clamp(idx, 0, TEAM_SIZES.length - 1);
  const snappedP = safeIdx / (TEAM_SIZES.length - 1);
  const visualP = dragP ?? snappedP;
  const isDragging = dragP !== null;

  const previewIdx = useMemo(() => {
    if (dragP == null) return safeIdx;
    return clamp(Math.round(dragP * (TEAM_SIZES.length - 1)), 0, TEAM_SIZES.length - 1);
  }, [dragP, safeIdx]);

  const displayIdx = dragP == null ? safeIdx : previewIdx;
  const selectedSize = TEAM_SIZES[displayIdx];

  const knobLeft = useMemo(() => START_X + visualP * TRAVEL, [visualP, START_X, TRAVEL]);
  const fillWidth = useMemo(() => clamp(knobLeft - GAP, KNOB, railW), [knobLeft, railW]);

  function knobLeftForIndex(i: number) {
    const p = i / (TEAM_SIZES.length - 1);
    return START_X + p * TRAVEL;
  }

  function pFromClientX(clientX: number) {
    const el = railRef.current;
    if (!el) return 0;
    const r = el.getBoundingClientRect();
    const x = clamp(clientX - r.left, 0, railW);
    return clamp((x - START_X) / TRAVEL, 0, 1);
  }

  function updateFromClientX(clientX: number) {
    const rawP = pFromClientX(clientX);
    const nearestIndex = Math.round(rawP * (TEAM_SIZES.length - 1));
    const stepP = nearestIndex / (TEAM_SIZES.length - 1);
    const rawKnobLeft = START_X + rawP * TRAVEL;
    const stepKnobLeft = START_X + stepP * TRAVEL;
    const dist = Math.abs(rawKnobLeft - stepKnobLeft);

    let nextP = rawP;

    if (lockedStepRef.current != null) {
      const lockedP = lockedStepRef.current / (TEAM_SIZES.length - 1);
      const lockedLeft = START_X + lockedP * TRAVEL;
      if (Math.abs(rawKnobLeft - lockedLeft) <= RELEASE_PX) {
        nextP = lockedP;
      } else {
        lockedStepRef.current = null;
      }
    }

    if (lockedStepRef.current == null && dist <= MAGNET_PX) {
      lockedStepRef.current = nearestIndex;
      nextP = stepP;
    }

    lastPRef.current = nextP;
    setDragP(nextP);
  }

  function onPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    draggingRef.current = true;
    lockedStepRef.current = null;
    e.currentTarget.setPointerCapture(e.pointerId);
    updateFromClientX(e.clientX);
  }

  function onPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (!draggingRef.current) return;
    updateFromClientX(e.clientX);
  }

  function onPointerUp() {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    const next = Math.round(lastPRef.current * (TEAM_SIZES.length - 1));
    setIdx(clamp(next, 0, TEAM_SIZES.length - 1));
    lockedStepRef.current = null;
    setDragP(null);
  }

  async function handleContinue() {
    if (!user) { setErr("Not signed in."); return; }

    setBusy(true);
    setErr(null);

    try {
      const ownerUid = user.uid;
      const teamSize = selectedSize.value;

      await Promise.all([
        setDoc(doc(db, "users", ownerUid), {
          teamSize,
          onboarding: { step: "team-size", teamSize, teamSizeCompletedAt: serverTimestamp() },
          updatedAt: serverTimestamp(),
        }, { merge: true }),
        setDoc(doc(db, "businesses", ownerUid), {
          teamSize,
          onboarding: { step: "team-size", teamSize, teamSizeCompletedAt: serverTimestamp() },
          updatedAt: serverTimestamp(),
        }, { merge: true }),
        setDoc(doc(db, "users", ownerUid, "prefs", "bantico"), {
          teamSize,
          updatedAt: serverTimestamp(),
        }, { merge: true }),
      ]);

      if (typeof window !== "undefined") {
        window.localStorage.setItem("bantico.teamSize", teamSize);
      }

      trackBanticoEvent("team_size_selected", { userId: ownerUid, ownerUid, teamSize });

      onContinue();
    } catch (e: any) {
      setErr(e?.message || "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-[520px] flex-col gap-8 px-4 pb-8 pt-[128px]">
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onBack}
              className="relative inline-flex h-7 items-center justify-center rounded border border-transparent px-2 text-[#111827] transition hover:bg-black/[0.05]"
              aria-label="Go back"
            >
              <ArrowLeftIcon />
            </button>
           <h1 className="font-serif text-3xl font-normal leading-[0.95] tracking-[-0.055em] text-[#111111]">

              What's your team size?
            </h1>
          </div>
          <p className="max-w-[420px] font-sans text-sm font-normal leading-[1.45] text-[#69707d]">
            We'll configure notifications and seats accordingly.
          </p>
        </div>
      </div>

      <form
        className="flex flex-col gap-12"
        onSubmit={(e) => { e.preventDefault(); if (!busy) handleContinue(); }}
      >
        <div className="flex flex-col gap-6">
          {/* Selected label */}
          <div>
            <p className="text-[48px] font-normal leading-none tracking-[-0.06em] text-[#4F3BF4]">
              {selectedSize.label}
            </p>
            <p className="mt-1 text-sm text-[#69707d]">
              {displayIdx === 0
                ? "Solo, just you"
                : displayIdx === TEAM_SIZES.length - 1
                ? "Large team, we'll set up multiple seats"
                : "Small team, shared campaigns and alerts"}
            </p>
          </div>

          {/* Slider rail */}
          <div
            ref={railRef}
            className="relative h-10 w-full cursor-pointer select-none active:cursor-grabbing"
            style={{ touchAction: "none" }}
            role="slider"
            aria-label="Team size"
            aria-valuemin={0}
            aria-valuemax={TEAM_SIZES.length - 1}
            aria-valuenow={safeIdx}
            aria-valuetext={selectedSize.label}
            tabIndex={0}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onPointerLeave={onPointerUp}
            onKeyDown={(e) => {
              if (e.key === "ArrowLeft") setIdx((v) => clamp(v - 1, 0, TEAM_SIZES.length - 1));
              if (e.key === "ArrowRight") setIdx((v) => clamp(v + 1, 0, TEAM_SIZES.length - 1));
            }}
          >
            {/* Track background */}
            <div className="absolute left-0 top-0 h-10 w-full rounded-full bg-[#e7e9ee]" />

            {/* Fill */}
            <div
              className={["absolute left-0 top-0 h-10 rounded-full bg-gradient-to-r from-[#C9C2FF] via-[#7B67FF] to-[#4F3BF4]", isDragging ? "" : "transition-[width] duration-150 ease-out"].join(" ")}
              style={{ width: fillWidth }}
            />

            {/* Knob */}
            <div
              className={["pointer-events-none absolute top-0 h-10 w-10 rounded-full bg-white ring-1 ring-black/[0.06] shadow-[0_4px_16px_rgba(17,24,39,0.12)]", isDragging ? "" : "transition-transform duration-150 ease-out"].join(" ")}
              style={{ transform: `translateX(${knobLeft}px)` }}
              aria-hidden
            />

            {/* Step dots */}
            {TEAM_SIZES.map((size, i) => {
              const dotCenter = knobLeftForIndex(i) + KNOB / 2;
              const dotLeft = dotCenter - DOT / 2;
              const active = i <= displayIdx;
              return (
                <button
                  key={size.value}
                  type="button"
                  className={["absolute top-1/2 h-2 w-2 -translate-y-1/2 rounded-full transition", active ? "bg-white" : "bg-[#c4cad4] hover:bg-[#a0a7b3]"].join(" ")}
                  style={{ left: dotLeft }}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => { e.preventDefault(); e.stopPropagation(); setDragP(null); setIdx(i); }}
                  aria-label={`Select ${size.label}`}
                />
              );
            })}
          </div>

          {/* Labels */}
          <div className="flex justify-between text-xs font-medium text-[#69707d]">
            {TEAM_SIZES.map((size) => (
              <span key={size.value}>{size.label}</span>
            ))}
          </div>
        </div>

        {err ? <p className="text-sm text-rose-600">{err}</p> : null}

        <button
          type="submit"
          disabled={busy}
          className="inline-flex h-9 w-fit items-center justify-center rounded border border-transparent bg-[#111827] px-3 text-sm font-medium text-white transition hover:bg-[#252f3f] disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy ? "Saving..." : "Continue"}
        </button>
      </form>
    </div>
  );
}