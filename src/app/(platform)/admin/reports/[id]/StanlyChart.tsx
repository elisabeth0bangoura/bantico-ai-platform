"use client";

// Original Stanley funnel SVG, motion paths, stage colors, labels and pills
// from StanlyChart(1).tsx. The Reports detail page supplies outreach counts.
// The original website-visitor/Projects Firebase loader is intentionally not
// used here because market tests live in Organisation/.../WorkSpace/.../Agents.
import React, { useId, useMemo } from "react";
import { motion } from "framer-motion";

type FunnelCounts = {
  reached: number;
  visited: number;
  signups: number;
  paid: number;
};

type FunnelCountsInput = Partial<
  Record<keyof FunnelCounts, number | null | undefined>
>;

type StageLabelsInput = Partial<
  Record<keyof FunnelCounts, string | null | undefined>
>;

type StageTooltipTitlesInput = Partial<
  Record<keyof FunnelCounts, string | null | undefined>
>;

type StageDropOffCountsInput = Partial<
  Record<keyof FunnelCounts, number | null | undefined>
>;

type Stage = {
  id: keyof FunnelCounts;
  label: string;
  tooltipTitle: string;
  color: string;
  value: number;
  percentage: number;
  dropOffCount: number;
  dropOffPct: number;
};
const STANLEY_WIDTH = 1152;
const STANLEY_HEIGHT = 399;
const FUNNEL_HEIGHT = 339;
const BOTTOM_LABEL_HEIGHT = 60;

const AXIS_DOT_COUNT = 12;
const AXIS_DOT_SIZE = 5;
const AXIS_DOT_ROW_TOP = FUNNEL_HEIGHT + 30;
const AXIS_LABEL_ROW_TOP = FUNNEL_HEIGHT + 20;

const FUNNEL_CENTER_Y = FUNNEL_HEIGHT / 2;
const MAX_BAND_HEIGHT = 237.3;
const MIN_BAND_HEIGHT = 8;


const STANLEY_COLORS = [
  "#8881FE", // Contacted
  "#286CFB", // Accepted
  "#00C5DF", // Replied
  "#FFA62B", // Interested
];


const CHART_TRANSITION = {
  duration: 0.55,
  ease: [0.22, 1, 0.36, 1] as const,
};
const ZERO_FUNNEL_COUNTS: FunnelCounts = {
  reached: 0,
  visited: 0,
  signups: 0,
  paid: 0,
};

const DEFAULT_STAGE_LABELS: Record<keyof FunnelCounts, string> = {
  reached: "Visitors",
  visited: "Visited",
  signups: "Sign-up",
  paid: "Paid",
};

const DEFAULT_STAGE_TOOLTIP_TITLES: Record<keyof FunnelCounts, string> = {
  reached: "Campaign visitors",
  visited: "Most common first real page",
  signups: "Most common next real page",
  paid: "Most common later real page",
};
function fmtNumber(n: number) {
  return new Intl.NumberFormat("en-US").format(n);
}

function fmtPct(n: number) {
  if (n > 0 && n < 0.1) return "<0.1%";
  return `${n.toFixed(1)}%`;
}

function clampNum(n: number, min: number, max: number) {
  return Math.min(Math.max(n, min), max);
}

function toSafeNumber(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return value;

  if (typeof value === "string") {
    const cleaned = value.replace(/[$,€£\s,]/g, "");
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function toSafeText(value: unknown, fallback: string) {
  const text = String(value ?? "").trim();
  return text.length ? text : fallback;
}

function toSafeString(value: unknown) {
  return String(value ?? "").trim();
}

function normalizeFunnelCounts(input?: FunnelCountsInput): FunnelCounts {
  const reached = clampNum(
    Math.round(toSafeNumber(input?.reached)),
    0,
    Number.MAX_SAFE_INTEGER
  );

  const visited = clampNum(Math.round(toSafeNumber(input?.visited)), 0, reached);
  const signups = clampNum(Math.round(toSafeNumber(input?.signups)), 0, visited);
  const paid = clampNum(Math.round(toSafeNumber(input?.paid)), 0, signups);

  return {
    reached,
    visited,
    signups,
    paid,
  };
}

function normalizeStageDropOffCounts(
  input?: StageDropOffCountsInput,
  counts?: FunnelCounts
): Record<keyof FunnelCounts, number> {
  const safeCounts = normalizeFunnelCounts(counts ?? ZERO_FUNNEL_COUNTS);

  return {
    reached: clampNum(
      Math.round(toSafeNumber(input?.reached)),
      0,
      safeCounts.reached
    ),
    visited: clampNum(
      Math.round(toSafeNumber(input?.visited)),
      0,
      safeCounts.visited
    ),
    signups: clampNum(
      Math.round(toSafeNumber(input?.signups)),
      0,
      safeCounts.signups
    ),
    paid: clampNum(Math.round(toSafeNumber(input?.paid)), 0, safeCounts.paid),
  };
}

function isZeroFunnelCounts(counts: FunnelCounts) {
  return (
    counts.reached === 0 &&
    counts.visited === 0 &&
    counts.signups === 0 &&
    counts.paid === 0
  );
}

function buildStages(
  counts: FunnelCounts,
  stageLabels?: StageLabelsInput,
  stageTooltipTitles?: StageTooltipTitlesInput,
  stageDropOffCounts?: StageDropOffCountsInput
): Stage[] {
  const safeCounts = normalizeFunnelCounts(counts);

  const safeDropOffCounts = normalizeStageDropOffCounts(
    stageDropOffCounts,
    safeCounts
  );

  const values = [
    safeCounts.reached,
    safeCounts.visited,
    safeCounts.signups,
    safeCounts.paid,
  ];

  const stageIds: (keyof FunnelCounts)[] = [
    "reached",
    "visited",
    "signups",
    "paid",
  ];

  const firstValue = Math.max(values[0], 1);

  return stageIds.map((id, index) => {
    const currentValue = values[index];
    const nextValue =
      index === values.length - 1 ? currentValue : values[index + 1];

    const percentage = currentValue > 0 ? (currentValue / firstValue) * 100 : 0;

    const explicitDropOff = clampNum(
      Math.round(toSafeNumber(safeDropOffCounts[id])),
      0,
      currentValue
    );

    const fallbackDropOff =
      index === values.length - 1 ? 0 : Math.max(0, currentValue - nextValue);

    const dropOffCount =
      stageDropOffCounts?.[id] != null ? explicitDropOff : fallbackDropOff;

    const dropOffPct =
      currentValue > 0 ? (dropOffCount / currentValue) * 100 : 0;

    return {
      id,
      label: toSafeText(stageLabels?.[id], DEFAULT_STAGE_LABELS[id]),
      tooltipTitle: toSafeText(
        stageTooltipTitles?.[id],
        DEFAULT_STAGE_TOOLTIP_TITLES[id]
      ),
      color: STANLEY_COLORS[index % STANLEY_COLORS.length],
      value: currentValue,
      percentage,
      dropOffCount,
      dropOffPct,
    };
  });
}

function getBandHeight(stage: Stage, isZeroState: boolean) {
  if (isZeroState) return MIN_BAND_HEIGHT;
  if (stage.value <= 0) return MIN_BAND_HEIGHT;

  const visualMinForNonZero = 46;

  return clampNum(
    MAX_BAND_HEIGHT * Math.sqrt(stage.percentage / 100),
    visualMinForNonZero,
    MAX_BAND_HEIGHT
  );
}

function buildStanleySegmentPath(
  stages: Stage[],
  index: number,
  isZeroState: boolean
) {
  const safeStageCount = Math.max(1, stages.length);
  const dynamicStageWidth = STANLEY_WIDTH / safeStageCount;

  const stage = stages[index];
  const nextStage = stages[index + 1] ?? stage;

  const x0 = index * dynamicStageWidth;
  const x1 = x0 + dynamicStageWidth;

  const h0 = getBandHeight(stage, isZeroState);
  const h1 =
    index === stages.length - 1
      ? h0
      : getBandHeight(nextStage, isZeroState);

  const topStart = FUNNEL_CENTER_Y - h0 / 2;
  const topEnd = FUNNEL_CENTER_Y - h1 / 2;
  const bottomStart = FUNNEL_CENTER_Y + h0 / 2;
  const bottomEnd = FUNNEL_CENTER_Y + h1 / 2;

  const straightX = x0 + dynamicStageWidth * 0.25;
  const controlX = x0 + dynamicStageWidth * 0.625;

  return `
    M ${x0} ${topStart}
    L ${straightX} ${topStart}
    C ${controlX} ${topStart}, ${controlX} ${topEnd}, ${x1} ${topEnd}
    L ${x1} ${bottomEnd}
    C ${controlX} ${bottomEnd}, ${controlX} ${bottomStart}, ${straightX} ${bottomStart}
    L ${x0} ${bottomStart}
    Z
  `;
}

function StageIcon({ stage }: { stage: Stage }) {
  const id = stage.id.toLowerCase();
  const label = stage.label.toLowerCase();

  const isVisitor =
    id.includes("reached") ||
    label.includes("visitor") ||
    label.includes("campaign");

  const isPage =
    id.includes("visited") ||
    label === "/" ||
    label.startsWith("/") ||
    label.includes("page");

  const isSignup =
    id.includes("signups") ||
    label.includes("signup") ||
    label.includes("sign-up");

  const isPaid =
    id.includes("paid") ||
    label.includes("paid") ||
    label.includes("customer") ||
    label.includes("convert");

  if (isVisitor) {
    return (
      <svg
        width="14"
        height="14"
        fill="none"
        viewBox="0 0 16 16"
        className="size-3.5 shrink-0 text-zinc-500"
        aria-hidden="true"
      >
        <circle
          cx="8"
          cy="8"
          r="5.25"
          stroke="currentColor"
          strokeWidth="1.45"
        />
        <circle
          cx="8"
          cy="8"
          r="1.65"
          stroke="currentColor"
          strokeWidth="1.45"
        />
        <path
          d="M8 1.25V3.1M8 12.9V14.75M1.25 8H3.1M12.9 8H14.75"
          stroke="currentColor"
          strokeWidth="1.45"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  if (isPage) {
    return (
      <svg
        width="14"
        height="14"
        fill="none"
        viewBox="0 0 16 16"
        className="size-3.5 shrink-0 text-zinc-500"
        aria-hidden="true"
      >
        <path
          d="M5.25 2.25L11.85 8.35C12.18 8.65 12.02 9.2 11.58 9.3L8.95 9.9C8.78 9.94 8.64 10.05 8.56 10.2L7.22 12.72C7 13.13 6.4 13.04 6.3 12.58L4.48 2.82C4.4 2.38 4.92 1.95 5.25 2.25Z"
          stroke="currentColor"
          strokeWidth="1.45"
          strokeLinejoin="round"
        />
        <path
          d="M10.8 3.1L11.95 1.95M12.05 5.7H14M8.15 2.15V1"
          stroke="currentColor"
          strokeWidth="1.45"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  if (isSignup) {
    return (
      <svg
        width="14"
        height="14"
        fill="none"
        viewBox="0 0 16 16"
        className="size-3.5 shrink-0 text-zinc-500"
        aria-hidden="true"
      >
        <path
          d="M8.65 1.6L3.65 8.55C3.42 8.87 3.65 9.32 4.05 9.32H7.05L6.45 14.35C6.39 14.86 7.04 15.1 7.34 14.68L12.35 7.72C12.58 7.4 12.35 6.95 11.95 6.95H8.95L9.55 1.92C9.61 1.41 8.96 1.18 8.65 1.6Z"
          stroke="currentColor"
          strokeWidth="1.45"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  if (isPaid) {
    return (
      <svg
        width="14"
        height="14"
        fill="none"
        viewBox="0 0 16 16"
        className="size-3.5 shrink-0 text-zinc-500"
        aria-hidden="true"
      >
        <circle
          cx="8"
          cy="8"
          r="5.75"
          stroke="currentColor"
          strokeWidth="1.45"
        />
        <path
          d="M5.35 8.15L7.15 9.95L10.85 6.25"
          stroke="currentColor"
          strokeWidth="1.55"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  return (
    <svg
      width="14"
      height="14"
      fill="none"
      viewBox="0 0 16 16"
      className="size-3.5 shrink-0 text-zinc-500"
      aria-hidden="true"
    >
      <circle
        cx="8"
        cy="8"
        r="5.75"
        stroke="currentColor"
        strokeWidth="1.45"
      />
      <path
        d="M8 5.25V8.35L10.2 9.65"
        stroke="currentColor"
        strokeWidth="1.45"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** A visual-only adaptation of the original Stanley Chart.
 * Counts are real market-test cohorts, not website visitor journeys.
 * The original 4-stage curved SVG, framer-motion, labels & pills are preserved.
 */
export default function StanlyChart({
  funnelCounts,
  stageLabels,
  stageCount = 4,
  height = STANLEY_HEIGHT,
  bleed = false,
}: {
  funnelCounts: FunnelCountsInput;
  stageLabels: StageLabelsInput;
  stageCount?: 3 | 4;
  /** Rendered height in px. The funnel scales to it; labels follow. */
  height?: number;
  /** Full-width hero style (like Visitors): stage dividers, no dot row. */
  bleed?: boolean;
}) {
  const scale = height / STANLEY_HEIGHT;
  const clipId = useId().replace(/:/g, "");
  const revealClipId = `${clipId}-funnel-reveal-clip`;
  const counts = useMemo(() => normalizeFunnelCounts(funnelCounts), [funnelCounts]);
  const isZeroState = useMemo(() => isZeroFunnelCounts(counts), [counts]);
  const chartStages = useMemo(() => buildStages(counts, stageLabels), [counts, stageLabels]);
  // Show the complete test journey even when later stages are zero.
  // This makes the stage where prospects haven't advanced visible.
  const visibleStages = chartStages.slice(0, stageCount);
  const visibleStageWidth = STANLEY_WIDTH / Math.max(1, visibleStages.length);
  const period = "market-test";
  return (
    <div className="relative w-full overflow-hidden bg-white" style={{ height }}>
      <div className="relative h-full w-full">
        {bleed ? (
          <div className="pointer-events-none absolute inset-0 flex" aria-hidden="true">
            {visibleStages.map((stage, index) => (
              <div key={`${stage.id}-divider`} className="h-full flex-1"
                style={{ borderLeft: index ? "1px solid #f0f0f0" : "0" }} />
            ))}
          </div>
        ) : null}
        <svg
          width="100%"
          height={height}
          viewBox={`0 0 ${STANLEY_WIDTH} ${STANLEY_HEIGHT}`}
          preserveAspectRatio="none"
          role="img"
          aria-label="Funnel chart"
          className="pointer-events-none block h-full w-full"
        >
          <title>Funnel chart visualization</title>

          <defs>
            {visibleStages.map((stage, index) => (
              <clipPath key={`${stage.id}-clip`} id={`${clipId}-clip-${index}`}>
                <rect
                  x={index * visibleStageWidth}
                  y="0"
                  width={visibleStageWidth}
                  height={STANLEY_HEIGHT}
                />
              </clipPath>
            ))}

            <clipPath id={revealClipId}>
              <rect
                x="0"
                y="0"
                width={STANLEY_WIDTH}
                height={STANLEY_HEIGHT}
              />
            </clipPath>
          </defs>

          <g clipPath={`url(#${revealClipId})`}>
            <g className="visx-group" transform="translate(0, 0)">
              {visibleStages.map((stage, index) => {
                const path = buildStanleySegmentPath(
                  visibleStages,
                  index,
                  isZeroState
                );

                return (
                  <g
                    key={`${stage.id}-segment`}
                    clipPath={`url(#${clipId}-clip-${index})`}
                    style={{
                      opacity: 1,
                      transition: "opacity 150ms ease-out",
                    }}
                  >
                    <motion.path
                      initial={false}
                      animate={{ d: path }}
                      transition={CHART_TRANSITION}
                      fill="none"
                      stroke={stage.color}
                      strokeWidth="24"
                      strokeOpacity="0.15"
                    />

                    <motion.path
                      initial={false}
                      animate={{ d: path }}
                      transition={CHART_TRANSITION}
                      fill="none"
                      stroke={stage.color}
                      strokeWidth="12"
                      strokeOpacity="0.3"
                    />

                    <motion.path
                      initial={false}
                      animate={{ d: path }}
                      transition={CHART_TRANSITION}
                      fill={stage.color}
                    />
                  </g>
                );
              })}
            </g>
          </g>
        </svg>

        <div
          className="pointer-events-none absolute inset-x-0 top-0 flex"
          style={{ height: FUNNEL_HEIGHT * scale }}
        >
          {visibleStages.map((stage) => (
            <div
              key={`${stage.id}-value-${period}-${stage.value}`}
              className="flex flex-1 items-center justify-center"
            >
              <motion.div
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.22, ease: "easeOut" }}
                className="flex h-6 items-center gap-1.5 rounded-full bg-white/80 px-2 backdrop-blur-md"
              >
                <span className="inline-flex items-center text-xs font-medium text-zinc-700">
                  {fmtNumber(stage.value)}
                </span>

                <span className="inline-flex items-center text-xs font-medium text-zinc-400">
                  {fmtPct(stage.percentage)}
                </span>
              </motion.div>
            </div>
          ))}
        </div>

        <div className="pointer-events-none absolute inset-0 flex">
          {visibleStages.map((stage) => (
            <div
              key={`${stage.id}-hit-area`}
              className="flex-1"
              title={`${stage.label}: ${fmtNumber(stage.value)} · ${fmtPct(
                stage.percentage
              )}`}
            />
          ))}
        </div>

        {!bleed ? <div
          className="pointer-events-none absolute left-0 right-0 z-10"
          style={{ top: AXIS_DOT_ROW_TOP * scale }}
        >
          {Array.from({ length: AXIS_DOT_COUNT }, (_, index) => {
            const left =
              3.2 + (index / Math.max(1, AXIS_DOT_COUNT - 1)) * 93.6;

            return (
              <span
                key={`axis-dot-${index}`}
                className="absolute rounded-full bg-zinc-200"
                style={{
                  left: `${left}%`,
                  width: AXIS_DOT_SIZE,
                  height: AXIS_DOT_SIZE,
                  transform: "translate(-50%, -50%)",
                }}
              />
            );
          })}
        </div> : null}

        <div
          className="pointer-events-none absolute left-0 right-0 z-20 flex"
          style={{
            top: AXIS_LABEL_ROW_TOP * scale,
            height: BOTTOM_LABEL_HEIGHT,
          }}
        >
          {visibleStages.map((stage) => (
            <div
              key={`${stage.id}-bottom-label`}
              className="flex flex-1 items-start justify-center"
            >
              <div className="flex h-6 items-center justify-center gap-1.5 rounded-full bg-zinc-100 px-3">
                <StageIcon stage={stage} />

                <span
                  className="max-w-[118px] truncate text-[12px] font-medium tracking-[-0.02em] text-zinc-500"
                  title={stage.label}
                >
                  {stage.label}
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}