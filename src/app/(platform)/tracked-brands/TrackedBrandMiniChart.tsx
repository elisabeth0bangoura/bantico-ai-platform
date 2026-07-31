"use client";

import React, { useMemo } from "react";

export type TrackedBrandPresenceMiniChartProps = {
  visibility: number;
  type: "own_brand" | "competitor";
};

const GREEN = "#31C85B";

function clampPercent(value: number) {
  return Math.max(0, Math.min(100, value));
}

export default function TrackedBrandPresenceMiniChart({
  visibility,
  type,
}: TrackedBrandPresenceMiniChartProps) {
  const chartRows = useMemo(() => {
    const base = clampPercent(visibility);

    const presenceValues =
      type === "competitor"
        ? [
            0,
            Math.max(6, Math.round(base * 0.5)),
            Math.max(8, Math.round(base * 0.72)),
            Math.max(10, base),
            0,
            Math.max(8, Math.round(base * 0.82)),
            Math.max(12, Math.round(base * 0.66)),
            Math.min(100, Math.max(16, base + 12)),
          ]
        : [
            Math.max(0, base - 30),
            0,
            Math.max(0, base - 16),
            base,
            Math.max(0, base - 10),
            Math.max(0, base - 4),
            0,
            Math.min(100, base + 8),
          ];

    const marketValues =
      type === "competitor"
        ? [70, 54, 64, 72, 58, 68, 60, 82]
        : [54, 48, 58, 66, 50, 62, 44, 70];

    return presenceValues.map((value, index) => ({
      id: `tracked-brand-presence-${index}`,
      value: Math.round(clampPercent(value)),
      market: marketValues[index],
    }));
  }, [type, visibility]);

  const maxValue = useMemo(() => {
    return Math.max(
      1,
      ...chartRows.map((row) => Math.max(row.value, row.market)),
    );
  }, [chartRows]);

  return (
    <section className="w-full bg-transparent">
      <div className="relative h-[58px] w-full overflow-hidden bg-transparent px-4">
        <div className="absolute bottom-[12px] left-4 right-4 h-px bg-black/[0.035]" />

        <div className="absolute bottom-[12px] left-4 right-4 top-0">
          {chartRows.map((row, index) => {
            const left =
              chartRows.length <= 1
                ? 0
                : (index / (chartRows.length - 1)) * 100;

            const hasPresence = row.value > 0;

            const marketHeight = Math.max(
              24,
              (clampPercent(row.market) / maxValue) * 46,
            );

            const yourHeight = hasPresence
              ? Math.max(10, (clampPercent(row.value) / maxValue) * 34)
              : 0;

            return (
              <div
                key={row.id}
                className="absolute bottom-0 -translate-x-1/2"
                style={{ left: `${left}%` }}
              >
                <div className="relative flex flex-col items-center">
                  <div className="relative flex items-end justify-center">
                    <div
                      className="absolute bottom-0 left-1/2 w-[12px] -translate-x-1/2 rounded-full bg-[#F3F3F3]"
                      style={{ height: marketHeight }}
                    />

                    {hasPresence ? (
                      <div
                        className="relative z-10 w-[8px] rounded-full"
                        style={{
                          height: yourHeight,
                          backgroundColor: GREEN,
                        }}
                      />
                    ) : (
                      <div
                        className="relative z-10 h-[10px] w-[10px] rounded-full border-[1.5px] border-dashed"
                        style={{
                          borderColor: GREEN,
                          backgroundColor: "rgba(49,200,91,0.12)",
                        }}
                      />
                    )}
                  </div>
                </div>

                <div className="absolute left-1/2 top-[calc(100%+3px)] h-1 w-1 -translate-x-1/2 rounded-full bg-black/[0.10]" />
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}