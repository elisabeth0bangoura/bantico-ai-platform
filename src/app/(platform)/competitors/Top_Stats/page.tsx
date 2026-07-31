"use client";

type DeltaTone = "good" | "bad" | "warn";

type SelectedCompetitorStats = {
  name: string;
  visibility: number;
  yourVisibility: number;
  promptsTheyWin: number;
};

function fmtDeltaPct(n: number) {
  const sign = n >= 0 ? "+" : "";
  return `${sign}${Math.round(n)}%`;
}

function getDeltaPillColors(tone: DeltaTone) {
  if (tone === "good") {
    return { bg: "#effbf2", text: "#33c758" };
  }

  if (tone === "warn") {
    return { bg: "#fff8eb", text: "#ffa600" };
  }

  return { bg: "#fff3f0", text: "#ff2f00" };
}

function StatMini({
  value,
  delta,
  label,
  inlineMeta,
  isPositiveGood = true,
  positiveTone,
  negativeTone,
}: {
  value: string;
  delta: number | string;
  label: string;
  inlineMeta?: string;
  isPositiveGood?: boolean;
  positiveTone?: DeltaTone;
  negativeTone?: DeltaTone;
}) {
  const isPositive =
    typeof delta === "number"
      ? delta >= 0
      : !String(delta).trim().startsWith("-");

  const resolvedTone: DeltaTone = isPositive
    ? positiveTone ?? (isPositiveGood ? "good" : "bad")
    : negativeTone ?? (isPositiveGood ? "bad" : "good");

  const deltaColors = getDeltaPillColors(resolvedTone);

  const deltaLabel =
    typeof delta === "number" ? fmtDeltaPct(delta) : String(delta).trim();

  return (
    <div className="min-w-[112px] shrink-0 text-left sm:min-w-[116px]">
      <div className="flex items-center gap-1.5 whitespace-nowrap text-[13px] font-medium leading-4 text-zinc-400 sm:text-sm">
        <span>{label}</span>
      </div>

      <div className="mt-1 flex items-center gap-1.5 whitespace-nowrap">
        <div className="text-[14px] font-medium leading-4 text-zinc-900 sm:text-[15px]">
          {value}
        </div>

        {inlineMeta ? (
          <div className="text-[12px] font-medium leading-4 text-zinc-400">
            {inlineMeta}
          </div>
        ) : null}
      </div>

      <div className="mt-1">
        <span
          className="inline-flex h-4 items-center rounded-[5px] px-1 text-[11px] font-medium leading-none"
          style={{
            backgroundColor: deltaColors.bg,
            color: deltaColors.text,
          }}
        >
          {deltaLabel}
        </span>
      </div>
    </div>
  );
}

export default function TopStatsHeader({
  selectedCompetitor,
}: {
  selectedCompetitor?: SelectedCompetitorStats | null;
}) {
  if (selectedCompetitor) {
    const gap =
      selectedCompetitor.yourVisibility - selectedCompetitor.visibility;

    return (
      <div className="mb-5 w-full overflow-x-auto scrollbar-hide [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
        <div className="flex w-max min-w-full flex-nowrap items-start gap-8 pb-1">
          <StatMini
            label="Selected competitor"
            value={selectedCompetitor.name}
            inlineMeta="tracked"
            delta="Live"
            positiveTone="good"
          />

          <StatMini
            label="Their visibility"
            value={`${selectedCompetitor.visibility}%`}
            inlineMeta={selectedCompetitor.name}
            delta={selectedCompetitor.visibility - selectedCompetitor.yourVisibility}
            isPositiveGood={false}
          />

          <StatMini
            label="Your visibility"
            value={`${selectedCompetitor.yourVisibility}%`}
            inlineMeta="Bantico"
            delta={gap}
            isPositiveGood
          />

          <StatMini
            label="Gap"
            value={`${Math.abs(gap)}% ${gap >= 0 ? "ahead" : "behind"}`}
            inlineMeta={`vs ${selectedCompetitor.name}`}
            delta={gap}
            isPositiveGood
          />

          <StatMini
            label="They win"
            value={`${selectedCompetitor.promptsTheyWin}`}
            inlineMeta="prompts"
            delta={selectedCompetitor.promptsTheyWin > 0 ? "Needs action" : "Good"}
            positiveTone={selectedCompetitor.promptsTheyWin > 0 ? "warn" : "good"}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="mb-5 w-full overflow-x-auto scrollbar-hide [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
      <div className="flex w-max min-w-full flex-nowrap items-start gap-8 pb-1">
        <StatMini
          label="Tracked competitors"
          value="4"
          inlineMeta="monitored"
          delta="+1"
        />

        <StatMini
          label="Beating you"
          value="2"
          inlineMeta="competitors"
          delta="-1"
          isPositiveGood={false}
        />

        <StatMini
          label="You win"
          value="10"
          inlineMeta="prompts"
          delta="+3"
        />

        <StatMini
          label="Biggest gap"
          value="26% behind"
          inlineMeta="vs Peec AI"
          delta="-3%"
          negativeTone="good"
        />
      </div>
    </div>
  );
}