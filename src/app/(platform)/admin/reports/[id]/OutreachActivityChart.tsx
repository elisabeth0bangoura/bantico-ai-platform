"use client";

import React, { useId, useMemo, useRef, useState, useEffect } from "react";
import { AnimatePresence, motion, useMotionValue, useMotionValueEvent, useSpring } from "framer-motion";

type Stage = "contacted" | "accepted" | "replied" | "interested";
type Channel = "linkedin" | "reddit";
export type OutreachActivityEvent = { id: string; channel: Channel; stage: Stage; at: number };
type Totals = Record<Channel, Record<Stage, number>>;
type Period = "7d" | "30d" | "all";

type Series = { stage: Stage; label: string; color: string; values: number[] };
const STAGES: Stage[] = ["contacted", "accepted", "replied", "interested"];
const COLORS: Record<Stage, string> = {
  contacted: "#8881FE", // Bantico purple, same as the Stanley funnel
  accepted: "#286CFB",
  replied: "#00C5DF",
  interested: "#FFA62B",
};
const pretty = (count: number) => new Intl.NumberFormat("en-US").format(count);
const dayStart = (at: number) => {
  const d = new Date(at);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};
const nextDay = (at: number) => {
  const d = new Date(at);
  d.setDate(d.getDate() + 1);
  return d.getTime();
};
const shortDay = (at: number) => new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const longDay = (at: number) => new Date(at).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" });

// Copied from VisitorsChartView's own rounded line construction.
function buildRoundedPath(points: Array<{ x: number; y: number }>) {
  if (!points.length) return "";
  if (points.length === 1) {
    return `M 0 ${points[0].y} L ${points[0].x} ${points[0].y}`;
  }
  let d = `M 0 ${points[0].y} L ${points[0].x} ${points[0].y}`;
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1];
    const curr = points[i];
    const mx = (prev.x + curr.x) / 2;
    const my = (prev.y + curr.y) / 2;
    d += `Q ${prev.x} ${prev.y} ${mx} ${my} `;
  }
  const last = points[points.length - 1];
  d += `T ${last.x} ${last.y}`;
  return d;
}

export default function OutreachActivityChart({ events, totals, loading }: {
  events: OutreachActivityEvent[];
  totals: Totals;
  loading: boolean;
}) {
  const [period, setPeriod] = useState<Period>("30d");
  const [channel, setChannel] = useState<Channel | "all">("all");
  const [visible, setVisible] = useState<Stage[]>(STAGES);
  const [hovered, setHovered] = useState<number | null>(null);
  const [width, setWidth] = useState(900);
  const ref = useRef<HTMLDivElement>(null);
  const uid = useId().replace(/:/g, "");

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const refresh = () => setWidth(Math.max(240, el.getBoundingClientRect().width));
    refresh();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(refresh);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const usableEvents = useMemo(() => events.filter(item =>
    Number.isFinite(item.at) && item.at > 0 && item.at <= Date.now() + 60_000 &&
    (channel === "all" || item.channel === channel)
  ), [events, channel]);
  const filteredTotals = useMemo(() => {
    const list = channel === "all" ? (["linkedin", "reddit"] as const) : ([channel] as const);
    return STAGES.reduce((out, stage) => {
      out[stage] = list.reduce((sum, kind) => sum + (
        kind === "reddit" && stage === "accepted" ? 0 : Math.max(0, totals[kind]?.[stage] ?? 0)
      ), 0);
      return out;
    }, {} as Record<Stage, number>);
  }, [channel, totals]);

  const timeline = useMemo(() => {
    const today = dayStart(Date.now());
    const days = period === "7d" ? 7 : period === "30d" ? 30 : 0;
    const earliest = usableEvents.length ? Math.min(...usableEvents.map(item => dayStart(item.at))) : today;
    const start = days ? dayStart(today - (days - 1) * 86_400_000) : Math.min(earliest, today);
    const dates: number[] = [];
    for (let day = start; day <= today && dates.length < 4000; day = nextDay(day)) dates.push(day);
    // Keep an 'All time' view readable even when the only event is today.
    if (dates.length === 1) dates.unshift(dayStart(dates[0] - 86_400_000));
    const series = STAGES.map(stage => {
      const sorted = usableEvents.filter(item => item.stage === stage).map(item => item.at).sort((a, b) => a - b);
      let cursor = 0;
      const values = dates.map(day => {
        const end = nextDay(day);
        while (cursor < sorted.length && sorted[cursor] < end) cursor++;
        return cursor;
      });
      return { stage, label: stage === "contacted" ? "Contacted" : stage === "accepted" ? "Accepted" : stage === "replied" ? "Replied" : "Interested", color: COLORS[stage], values };
    });
    return { dates, series };
  }, [usableEvents, period]);

  const hasLinkedIn = totals.linkedin.contacted > 0;
  const hasReddit = totals.reddit.contacted > 0;
  // Same chart geometry and bottom-dot axis as the supplied VisitorsChartView.tsx.
  const axisPadX = 24;
  const padTop = 40;
  const padBottom = 59.25;
  const height = 400;
  const chartBottom = height - padBottom;
  const plotHeight = chartBottom - padTop;
  const plotWidth = Math.max(1, width - axisPadX * 2);
  const maxValue = Math.max(1, ...timeline.series.filter(line => visible.includes(line.stage)).flatMap(line => line.values));
  const scaleMax = maxValue <= 5 ? 5 : Math.ceil(maxValue / 5) * 5;
  const getX = (index: number) => axisPadX + (timeline.dates.length <= 1 ? 0 : index * plotWidth / (timeline.dates.length - 1));
  const getY = (value: number) => padTop + plotHeight * (1 - value / scaleMax);
  const xPoints = timeline.dates.map((_, i) => getX(i));
  const axisDotY = chartBottom + 26.25;
  const axisTextY = chartBottom + 31.25;
  const pillTop = chartBottom + 17.25;
  const currentBucketIndex = timeline.dates.length - 1;
  const currentBucketX = getX(currentBucketIndex);
  const currentXTarget = useMotionValue(currentBucketX);
  const currentXSpring = useSpring(currentXTarget, { stiffness: 260, damping: 30, mass: 0.4 });
  const [visualCurrentX, setVisualCurrentX] = useState<number | null>(null);
  useMotionValueEvent(currentXSpring, "change", latest => setVisualCurrentX(Math.round(latest * 100) / 100));
  useEffect(() => {
    currentXTarget.set(currentBucketX);
    setVisualCurrentX(prev => prev ?? currentBucketX);
  }, [currentBucketX, currentXTarget]);
  const currentXLine = visualCurrentX ?? currentBucketX;
  const hoverXClamped = hovered === null ? null : getX(hovered);
  const hoverXTarget = useMotionValue(0);
  const hoverXSpring = useSpring(hoverXTarget, { stiffness: 420, damping: 38, mass: 0.32 });
  const [visualHoverX, setVisualHoverX] = useState<number | null>(null);
  useMotionValueEvent(hoverXSpring, "change", latest => setVisualHoverX(Math.round(latest * 100) / 100));
  useEffect(() => {
    if (hoverXClamped !== null) {
      hoverXTarget.set(hoverXClamped);
      setVisualHoverX(prev => prev ?? hoverXClamped);
    }
  }, [hoverXClamped, hoverXTarget]);
  const hoverXLine = hoverXClamped === null ? null : visualHoverX ?? hoverXClamped;
  const axisDotIndices = timeline.dates.map((_, index) => index)
    .filter(index => index > 0 && index < currentBucketIndex && (currentBucketIndex <= 90 || index % Math.ceil(currentBucketIndex / 64) === 0));
  const hideStartLabel = (hoverXLine !== null && Math.abs(hoverXLine - axisPadX) < 40) || (hovered === null && Math.abs(currentXLine - axisPadX) < 40);
  const hideEndLabel = (hoverXLine !== null && Math.abs(hoverXLine - (width - axisPadX)) < 40) || (hovered === null && Math.abs(currentXLine - (width - axisPadX)) < 40);
  const currentDisplayLabel = shortDay(timeline.dates[currentBucketIndex]);
  // Do not render zero-only series as colored horizontal lines across the chart.
  // Their counts remain in the legend and hover tooltip, and their curve appears
  // automatically once real activity has been recorded for the selected period.
  const activeLines: Series[] = timeline.series.filter(line =>
    visible.includes(line.stage) && line.values.some(value => value > 0)
  );
  const tooltip = hovered === null ? null : {
    date: timeline.dates[hovered],
    lines: timeline.series.map(line => ({...line, value: line.values[hovered] ?? 0 })),
    x: xPoints[hovered],
  };
  const recorded = STAGES.some(stage => {
    const values = timeline.series.find(line => line.stage === stage)?.values ?? [];
    return (values[values.length - 1] ?? 0) > 0;
  });
  const undated = STAGES.some(stage =>
    (channel !== "reddit" || stage !== "accepted") &&
    usableEvents.filter(event => event.stage === stage).length < filteredTotals[stage]
  );

  function move(event: React.MouseEvent<HTMLDivElement>) {
    const rect = ref.current?.getBoundingClientRect();
    if (!rect) return;
    const pixel = Math.max(axisPadX, Math.min(width - axisPadX, event.clientX - rect.left));
    const idx = Math.round(((pixel - axisPadX) / plotWidth) * (timeline.dates.length - 1));
    setHovered(Math.max(0, Math.min(timeline.dates.length - 1, idx)));
  }
  return (
    <section className="mtd-card outreach-activity" aria-label="Outreach activity over time">
      <div className="activity-head">
        <div>
          <p className="mtd-eyebrow">Market performance</p>
          <h2>Outreach activity</h2>
          <p>How recorded outreach milestones accumulate over the selected period.</p>
        </div>
        <div className="activity-selectors">
          {hasLinkedIn && hasReddit ? <div className="activity-segment" role="group" aria-label="Channel">
            {(["all", "linkedin", "reddit"] as const).map(item => <button type="button" key={item} aria-pressed={channel === item} onClick={() => setChannel(item)}>{item === "all" ? "All" : item === "linkedin" ? "LinkedIn" : "Reddit"}</button>)}
          </div> : null}
          <div className="activity-segment" role="group" aria-label="Date range">
            {(["7d", "30d", "all"] as const).map(item => <button type="button" key={item} aria-pressed={period === item} onClick={() => setPeriod(item)}>{item === "7d" ? "7 days" : item === "30d" ? "30 days" : "All time"}</button>)}
          </div>
        </div>
      </div>
      <div className="activity-legend" aria-label="Displayed metrics">
        {timeline.series.filter(line => !(channel === "reddit" && line.stage === "accepted")).map(line => (
          <button key={line.stage} type="button" className="activity-legend-item" aria-pressed={visible.includes(line.stage)} onClick={() => setVisible(prev => prev.includes(line.stage) ? (prev.length > 1 ? prev.filter(id => id !== line.stage) : prev) : [...prev, line.stage])}>
            <span className="activity-legend-dot" style={{ background: line.color }} />
            <span>{line.label}</span><strong>{pretty(filteredTotals[line.stage])}</strong>
          </button>
        ))}
      </div>
      <div ref={ref} className="activity-graph" onMouseMove={move} onMouseLeave={() => setHovered(null)}>
        <svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Cumulative recorded outreach milestones by date">
          <defs>
            {activeLines.map(line => (
              <linearGradient key={line.stage} id={`activity-fill-${line.stage}-${uid}`} x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor={line.color} stopOpacity="0.20"/>
                <stop offset="50%" stopColor={line.color} stopOpacity="0"/>
                <stop offset="100%" stopColor={line.color} stopOpacity="0"/>
              </linearGradient>
            ))}
          </defs>
          {[0.25, 0.5, 0.75].map(fraction => {
            const value = Math.round(scaleMax * fraction);
            const y = getY(value);
            return <g key={fraction}>
              <line x1="0" x2={width} y1={y} y2={y} stroke="rgba(0,0,0,0.12)" strokeWidth="1" strokeDasharray="2 5" />
              <text x="22" y={y} dominantBaseline="middle" fill="#a1a1aa" fontSize="12">{value}</text>
            </g>;
          })}
          {/* Preserve VisitorsChartView's gradient-filled, smoothly rounded curves. */}
          {activeLines.map(line => {
            const points = line.values.map((value, i) => ({ x: getX(i), y: getY(value) }));
            const path = buildRoundedPath(points);
            const filled = `${path} L ${width} ${chartBottom} L 0 ${chartBottom} Z`;
            return <g key={line.stage}>
              <path d={filled} fill={`url(#activity-fill-${line.stage}-${uid})`} />
              <motion.path d={path} stroke={line.color} fill="none" strokeWidth={line.stage === "contacted" ? 2.7 : 2.4} strokeLinecap="round" strokeLinejoin="round" initial={{ pathLength: 0, opacity: 0 }} animate={{ pathLength: 1, opacity: hovered === null ? 0.75 : 0.54 }} transition={{ duration: 0.9, ease: "easeOut" }} />
              {hovered !== null ? <circle cx={getX(hovered)} cy={getY(line.values[hovered] ?? 0)} r="4" fill={line.color} stroke="white" strokeWidth="2" /> : null}
            </g>;
          })}
          {/* Original bottom dot markers from VisitorsChartView, including hiding dots beneath the guide. */}
          <g>
            {axisDotIndices.map(index => {
              const x = getX(index);
              const isNearHover = hoverXLine !== null && Math.abs(x - hoverXLine) < 20;
              const isCurrentDot = hovered === null && Math.abs(x - currentXLine) < 2;
              return <circle key={index} cx={x} cy={axisDotY} r="3" fill="var(--bg-a3, #00000014)" style={{ opacity: isNearHover || isCurrentDot ? 0 : 1, transition: "opacity 0.1s" }} />;
            })}
            {!hideStartLabel ? <text x={axisPadX} y={axisTextY} fill="var(--fg-2, #999)" fontSize="12" textAnchor="middle">{shortDay(timeline.dates[0])}</text> : null}
            {!hideEndLabel ? <text x={width-axisPadX} y={axisTextY} fill="var(--fg-2, #999)" fontSize="12" textAnchor="middle">{shortDay(timeline.dates[currentBucketIndex])}</text> : null}
          </g>
        </svg>
        {/* Same default current-period guide + light pill as the provided VisitorsChartView. */}
        {hovered === null ? <>
          <motion.div className="activity-current-guide" style={{ left: currentXLine, height: chartBottom + 32 }} />
          <div className="activity-axis-pill activity-axis-pill-current" style={{ left: currentXLine, top: pillTop }}>{currentDisplayLabel}</div>
        </> : null}
        <AnimatePresence>
          {hoverXLine !== null ? <motion.div key="hover-guide" initial={{ opacity: 0 }} animate={{ opacity: 0.22 }} exit={{ opacity: 0 }} transition={{ opacity: { duration: 0.12 } }} className="activity-hover-guide" style={{ left: hoverXLine, height: chartBottom + 32 }} /> : null}
        </AnimatePresence>
        {hoverXLine !== null && hovered !== null ? <div className="activity-axis-pill activity-axis-pill-hover" style={{ left: hoverXLine, top: pillTop }}>{shortDay(timeline.dates[hovered])}</div> : null}
        <AnimatePresence>
          {tooltip ? <motion.div key={`${channel}-${period}-${hovered}`} initial={{opacity:0,y:5}} animate={{opacity:1,y:0}} exit={{opacity:0,y:5}} transition={{duration:0.12}} className="activity-tooltip" style={{left:Math.max(12,Math.min(width-213,tooltip.x+12))}} role="tooltip">
            <strong>{longDay(tooltip.date)}</strong>
            {tooltip.lines.filter(line => visible.includes(line.stage) && !(channel === "reddit" && line.stage === "accepted")).map(line => <div key={line.stage}><span className="activity-legend-dot" style={{background:line.color}} />{line.label}<b>{pretty(line.value)}</b></div>)}
          </motion.div> : null}
        </AnimatePresence>
        <div className="activity-edge-fade activity-edge-fade-left" aria-hidden="true"/>
        <div className="activity-edge-fade activity-edge-fade-right" aria-hidden="true"/>
      </div>
      {loading && !recorded ? <p className="activity-note">Loading outreach activity…</p> : !recorded ? <p className="activity-note">No dated outreach activity is available in the selected period.</p> : null}
      {undated && !loading ? <p className="activity-note">The timeline includes only milestones with saved dates. Totals above may include additional accepted or replied people whose dates weren't recorded.</p> : null}
      <style>{`
        .outreach-activity{display:flex;flex-direction:column;gap:15px}
        .activity-head{display:flex;align-items:flex-start;justify-content:space-between;gap:20px;flex-wrap:wrap}
        .activity-head h2{font-size:21px;font-weight:600;letter-spacing:-.4px;margin:0 0 7px}
        .activity-head p:not(.mtd-eyebrow){font-size:14px;color:#777;line-height:1.6;margin:0}
        .activity-selectors{display:flex;gap:9px;flex-wrap:wrap}
        .activity-segment{display:flex;align-items:center;gap:3px;border-radius:999px;background:#f2f2f2;padding:3px}
        .activity-segment button{border:0;background:transparent;color:#6b6b6b;border-radius:999px;font-size:12px;font-weight:500;cursor:pointer;padding:7px 12px;white-space:nowrap}
        .activity-segment button[aria-pressed=true]{background:#fff;color:#171717}
        .activity-legend{display:flex;gap:8px;flex-wrap:wrap}
        .activity-legend-item{display:inline-flex;align-items:center;gap:8px;border:0;border-radius:999px;background:#f4f4f4;padding:9px 12px;color:#555;cursor:pointer;font-size:12px;white-space:nowrap}
        .activity-legend-item strong{font-size:13px;color:#171717}
        .activity-legend-item[aria-pressed=false]{opacity:.48}
        .activity-legend-dot{width:8px;height:8px;border-radius:50%;flex-shrink:0}
        .activity-graph{position:relative;width:100%;height:400px;min-height:400px;cursor:crosshair;touch-action:pan-y}
        .activity-graph svg{display:block;overflow:visible}
        .activity-current-guide,.activity-hover-guide{pointer-events:none;position:absolute;top:0;width:1.5px;transform:translateX(-50%);z-index:2}
        .activity-current-guide{background:#e8e8e8;opacity:1}
        .activity-hover-guide{background-image:repeating-linear-gradient(to bottom, #181925 0px, #181925 4px, transparent 4px, transparent 8px);z-index:3}
        .activity-axis-pill{pointer-events:none;position:absolute;z-index:6;display:inline-flex;align-items:center;justify-content:center;min-height:20px;border-radius:999px;padding:0 8px;white-space:nowrap;font-size:12px;font-weight:500;letter-spacing:-.035em;transform:translateX(-50%)}
        .activity-axis-pill-current{background:#e4e4e7;color:#52525b}
        .activity-axis-pill-hover{background:#18181b;color:#fff}
        .activity-edge-fade{pointer-events:none;position:absolute;top:0;bottom:0;width:24px;z-index:9}
        .activity-edge-fade-left{left:0;background:linear-gradient(to right,#fff 0%,rgba(255,255,255,0) 100%)}
        .activity-edge-fade-right{right:0;background:linear-gradient(to left,#fff 0%,rgba(255,255,255,0) 100%)}
        .activity-tooltip{position:absolute;top:19px;z-index:3;width:202px;max-width:calc(100% - 24px);pointer-events:none;background:#fff;border:1px solid #f0f0f0;border-radius:14px;padding:12px 14px;color:#171717;font-size:12px}
        .activity-tooltip>strong{display:block;margin-bottom:10px;font-size:12px;font-weight:600}
        .activity-tooltip>div{display:flex;align-items:center;gap:7px;margin-top:7px;color:#777}
        .activity-tooltip b{margin-left:auto;color:#171717}
        .activity-note{font-size:12px;line-height:1.6;color:#999;margin:0}
        @media(max-width:600px){.activity-head{gap:14px}.activity-selectors{width:100%}.activity-legend{gap:6px}.activity-legend-item{padding:8px 10px}}
      `}</style>
    </section>
  );
}
