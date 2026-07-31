"use client";

import React, { type ReactNode } from "react";
import { BarChart3, Check, ListChecks, X } from "lucide-react";

type TagTone = {
  bg: string;
  text: string;
};

const TAG_COLORS = {
  blue: {
    bg: "#DCEBFF",
    text: "#2563EB",
  },
  orange: {
    bg: "#FFE3C2",
    text: "#EA580C",
  },
  cyan: {
    bg: "#DDF7F7",
    text: "#0891B2",
  },
  green: {
    bg: "#DDF8DF",
    text: "#16A34A",
  },
  mint: {
    bg: "#E3F7C8",
    text: "#65A30D",
  },
  pink: {
    bg: "#FFE1E5",
    text: "#E11D48",
  },
  purple: {
    bg: "#E7D5FF",
    text: "#8A3FFC",
  },
  gray: {
    bg: "#F4F4F4",
    text: "#181925",
  },
};

export type FixListTodoCategory =
  | "website"
  | "sources"
  | "competitors"
  | "prompts"
  | "content";

export type FixListTodoPriority = "High" | "Medium" | "Low";
export type FixListTodoEffort = "Easy" | "Medium" | "Hard";
export type FixListTodoStatus = "Todo" | "Done" | "Declined";

export type FixListTodoTask = {
  id: string;
  category: FixListTodoCategory;
  title: string;
  signal: string;
  impact: "High impact" | "Medium impact" | "Low impact";
  priority: FixListTodoPriority;
  effort: FixListTodoEffort;
  status: FixListTodoStatus;
};

function getCategoryLabel(category: FixListTodoCategory) {
  if (category === "website") return "Website fixes";
  if (category === "sources") return "Source gaps";
  if (category === "competitors") return "Competitor gaps";
  if (category === "prompts") return "Prompt fixes";
  return "Content to create";
}

function getCategoryColor(category: FixListTodoCategory): TagTone {
  if (category === "website") return TAG_COLORS.blue;
  if (category === "sources") return TAG_COLORS.green;
  if (category === "competitors") return TAG_COLORS.purple;
  if (category === "prompts") return TAG_COLORS.orange;
  return TAG_COLORS.cyan;
}

function getPriorityColor(priority: FixListTodoPriority): TagTone {
  if (priority === "High") return TAG_COLORS.pink;
  if (priority === "Medium") return TAG_COLORS.orange;
  return TAG_COLORS.mint;
}

function getImpactColor(impact: FixListTodoTask["impact"]): TagTone {
  if (impact === "High impact") return TAG_COLORS.green;
  if (impact === "Medium impact") return TAG_COLORS.cyan;
  return TAG_COLORS.blue;
}

function getEffortColor(effort: FixListTodoEffort): TagTone {
  if (effort === "Easy") return TAG_COLORS.green;
  if (effort === "Medium") return TAG_COLORS.gray;
  return TAG_COLORS.pink;
}

function Pill({ children, color }: { children: ReactNode; color: TagTone }) {
  return (
    <span
      className="inline-flex h-[21px] items-center rounded-[6px] px-1.5 text-[10.5px] font-semibold leading-none"
      style={{
        backgroundColor: color.bg,
        color: color.text,
      }}
    >
      {children}
    </span>
  );
}

function ActionTaskCard({
  task,
  onClick,
  onStatusChange,
}: {
  task: FixListTodoTask;
  onClick: () => void;
  onStatusChange: (taskId: string, status: FixListTodoStatus) => void;
}) {
  return (
    <article
      onClick={onClick}
      className="flex min-h-[245px] cursor-pointer flex-col overflow-hidden rounded-[15px] border border-black/[0.06] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.035)] transition-all hover:border-black/[0.08]"
    >
      <div className="flex min-h-0 flex-1 flex-col px-4 pb-4 pt-4">
        <div className="mb-3 flex flex-wrap items-center gap-1.5">
          <span
            className="inline-flex h-[21px] items-center gap-1 rounded-[6px] px-1.5 text-[10.5px] font-semibold leading-none tracking-[-0.01em]"
            style={{
              backgroundColor: getEffortColor(task.effort).bg,
              color: getEffortColor(task.effort).text,
            }}
          >
            <BarChart3 size={11} strokeWidth={1.9} />
            {task.effort} effort
          </span>

          <Pill color={getPriorityColor(task.priority)}>
            {task.priority} priority
          </Pill>
        </div>

        <p className="line-clamp-4 text-[14px] font-medium leading-[21px] tracking-[-0.02em] text-[#181925]">
          {task.title}
        </p>

        <p className="mt-3 line-clamp-3 text-[11.5px] font-medium leading-4 tracking-[-0.01em] text-black/42">
          {task.signal}
        </p>

        <div className="mt-auto flex flex-wrap gap-1.5 pt-4">
          <Pill color={getCategoryColor(task.category)}>
            {getCategoryLabel(task.category)}
          </Pill>

          <Pill color={getImpactColor(task.impact)}>{task.impact}</Pill>
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-black/[0.055] px-4 py-3">
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onStatusChange(task.id, "Done");
          }}
          className="inline-flex h-7 items-center gap-1.5 rounded-[8px] bg-white px-2.5 text-[12px] font-medium tracking-[-0.01em] text-[#181925] shadow-[0px_0px_0px_1px_rgba(0,0,0,0.08)] transition hover:bg-[#FAFAFA]"
        >
          <Check size={13} strokeWidth={2} />
          Done
        </button>

        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onStatusChange(task.id, "Declined");
          }}
          className="inline-flex h-7 items-center gap-1.5 rounded-[8px] bg-[#F4F4F4] px-2.5 text-[12px] font-medium tracking-[-0.01em] text-[#181925] transition hover:bg-[#ECECEC]"
        >
          <X size={13} strokeWidth={2} />
          Decline
        </button>

        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onStatusChange(task.id, "Todo");
          }}
          className="inline-flex h-7 items-center gap-1.5 rounded-[8px] bg-white px-2.5 text-[12px] font-medium tracking-[-0.01em] text-[#181925] shadow-[0px_0px_0px_1px_rgba(0,0,0,0.08)] transition hover:bg-[#FAFAFA]"
        >
          <ListChecks size={13} strokeWidth={2} />
          Todo
        </button>
      </div>
    </article>
  );
}

export default function FixListTodoSection({
  tasks,
  selectedTaskId,
  onSelectTask,
  onStatusChange,
}: {
  tasks: FixListTodoTask[];
  selectedTaskId?: string | null;
  onSelectTask: (taskId: string) => void;
  onStatusChange: (taskId: string, status: FixListTodoStatus) => void;
}) {
  void selectedTaskId;

  if (tasks.length === 0) {
    return (
      <div className="flex min-h-[245px] items-center justify-center rounded-[15px] border border-black/[0.06] bg-white text-center shadow-[0_1px_2px_rgba(0,0,0,0.035)]">
        <div>
          <div className="text-[14px] font-semibold tracking-[-0.02em] text-[#181925]">
            No repairs here
          </div>
          <p className="mt-1 text-[12px] font-medium text-black/38">
            New tasks will appear when a product page creates a fix.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="grid gap-3 xl:grid-cols-3">
      {tasks.map((task) => (
        <ActionTaskCard
          key={task.id}
          task={task}
          onClick={() => onSelectTask(task.id)}
          onStatusChange={onStatusChange}
        />
      ))}
    </div>
  );
}