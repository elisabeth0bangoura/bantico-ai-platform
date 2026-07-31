"use client";

import { useMemo } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

type DashboardPeriod = "7 days" | "30 days" | "90 days";

type OpportunitySignalsChartProps = {
  period: DashboardPeriod;
};

type SignalRow = {
  signal: string;
  businesses: number;
};

const ACCENT = "#8B7CF6";

const SIGNALS_BY_PERIOD: Record<DashboardPeriod, SignalRow[]> = {
  "7 days": [
    { signal: "Outdated website", businesses: 9 },
    { signal: "Poor SEO", businesses: 7 },
    { signal: "Slow performance", businesses: 5 },
    { signal: "Mobile issues", businesses: 4 },
    { signal: "Weak conversion", businesses: 3 },
  ],
  "30 days": [
    { signal: "Outdated website", businesses: 18 },
    { signal: "Poor SEO", businesses: 14 },
    { signal: "Slow performance", businesses: 11 },
    { signal: "Mobile issues", businesses: 9 },
    { signal: "Weak conversion", businesses: 7 },
  ],
  "90 days": [
    { signal: "Outdated website", businesses: 44 },
    { signal: "Poor SEO", businesses: 36 },
    { signal: "Slow performance", businesses: 29 },
    { signal: "Mobile issues", businesses: 23 },
    { signal: "Weak conversion", businesses: 18 },
  ],
};

type SignalTooltipProps = {
  active?: boolean;
  payload?: Array<{
    payload?: SignalRow;
    value?: number;
  }>;
};

function SignalTooltip({ active, payload }: SignalTooltipProps) {
  if (!active || !payload?.length) {
    return null;
  }

  const row = payload[0]?.payload;

  if (!row) {
    return null;
  }

  return (
    <div className="pointer-events-none rounded-[12px] border border-black/[0.06] bg-white px-3 py-2.5 shadow-[0_12px_34px_rgba(15,23,42,0.12)]">
      <div className="text-[11px] font-medium text-black/45">
        Detected signal
      </div>

      <div className="mt-1 text-[12px] font-semibold text-[#17181D]">
        {row.signal}
      </div>

      <div className="mt-1.5 flex items-center gap-2 text-[11px] font-medium text-black/55">
        <span
          className="h-2 w-2 rounded-full"
          style={{ backgroundColor: ACCENT }}
        />

        <span>
          {row.businesses}{" "}
          {row.businesses === 1 ? "potential client" : "potential clients"}
        </span>
      </div>
    </div>
  );
}

export default function OpportunitySignalsChart({
  period,
}: OpportunitySignalsChartProps) {
  const data = useMemo(() => SIGNALS_BY_PERIOD[period], [period]);

  const maxValue = useMemo(
    () => Math.max(...data.map((item) => item.businesses), 1),
    [data],
  );

  return (
    <div className="h-[230px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={data}
          layout="vertical"
          margin={{
            top: 2,
            right: 6,
            bottom: 2,
            left: 0,
          }}
          barCategoryGap={13}
        >
          <CartesianGrid
            horizontal={false}
            stroke="rgba(17,24,39,0.06)"
            strokeDasharray="3 5"
          />

          <XAxis
            type="number"
            domain={[0, Math.ceil(maxValue * 1.12)]}
            hide
          />

          <YAxis
            type="category"
            dataKey="signal"
            width={112}
            axisLine={false}
            tickLine={false}
            tick={{
              fill: "rgba(23,24,29,0.58)",
              fontSize: 11,
              fontWeight: 500,
            }}
          />

          <Tooltip
            shared={false}
            cursor={false}
            content={<SignalTooltip />}
            isAnimationActive={false}
            wrapperStyle={{
              pointerEvents: "none",
              outline: "none",
            }}
          />

          <Bar
            dataKey="businesses"
            fill={ACCENT}
            radius={[0, 7, 7, 0]}
            background={{
              fill: "#F1F2F4",
              radius: 7,
            }}
            isAnimationActive
            animationDuration={450}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}