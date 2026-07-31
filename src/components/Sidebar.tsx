"use client";

import React, { useMemo } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  Search,
  MessagesSquare,
  Trophy,
  HeartHandshake,
  Kanban,
  ListTodo,
  BarChart3,
  TrendingUp,
  Radar,
  FolderKanban,
  Users,
  CreditCard,
  Settings,
} from "lucide-react";

type NavItem = {
  label: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: number | string;
  disabled?: boolean;
};

type SidebarCounts = {
  conversations?: number;
  pipeline?: number;
  actionCenter?: number;
};

function cn(...xs: Array<string | false | null | undefined>) {
  return xs.filter(Boolean).join(" ");
}

function Badge({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center rounded-full bg-black/[0.05] px-2 py-0.5 text-[11px] font-medium text-[#111] ring-1 ring-black/5">
      {children}
    </span>
  );
}

function NavRow({
  item,
  active,
}: {
  item: NavItem;
  active: boolean;
}) {
  const Icon = item.icon;

  return (
    <Link
      href={item.disabled ? "#" : item.href}
      onClick={(event) => {
        if (item.disabled) {
          event.preventDefault();
        }
      }}
      aria-current={active ? "page" : undefined}
      className={cn(
        "group flex items-center justify-between rounded-2xl px-3 py-2 transition",
        item.disabled
          ? "cursor-not-allowed opacity-50"
          : "hover:bg-black/[0.03]",
        active
          ? "bg-black/[0.05] ring-1 ring-black/5"
          : "bg-transparent"
      )}
    >
      <div
        className={cn(
          "flex min-w-0 items-center gap-2.5 text-[13px] tracking-[-0.01em]",
          active
            ? "font-medium text-[#111]"
            : "font-normal text-[#3f3f46]"
        )}
      >
        <Icon
          className={cn(
            "h-4 w-4 shrink-0",
            active ? "text-[#111]" : "text-black/45"
          )}
        />

        <span className="truncate">{item.label}</span>
      </div>

      {typeof item.badge !== "undefined" ? (
        <Badge>{item.badge}</Badge>
      ) : null}
    </Link>
  );
}

function NavSection({
  label,
  items,
  pathname,
}: {
  label: string;
  items: NavItem[];
  pathname: string;
}) {
  const isActive = (href: string) => {
    if (href === "/dashboard") {
      return pathname === "/dashboard";
    }

    return pathname === href || pathname.startsWith(`${href}/`);
  };

  return (
    <div className="space-y-2">
      <div className="px-2 py-1 text-[11px] font-medium tracking-[0.12em] text-[#a1a1aa]">
        {label.toUpperCase()}
      </div>

      <div className="space-y-1">
        {items.map((item) => (
          <NavRow
            key={item.href}
            item={item}
            active={isActive(item.href)}
          />
        ))}
      </div>
    </div>
  );
}

export default function Sidebar({
  brand = "Bantico",
  counts,
}: {
  brand?: string;
  counts?: SidebarCounts;
}) {
  const pathname = usePathname();
  const BASE = "/dashboard";

  const main: NavItem[] = useMemo(
    () => [
      {
        label: "Hello",
        href: BASE,
        icon: LayoutDashboard,
      },
      {
        label: "Discover",
        href: `${BASE}/discover`,
        icon: Search,
      },
      {
        label: "Conversations",
        href: `${BASE}/conversations`,
        icon: MessagesSquare,
        badge: counts?.conversations,
      },
      {
        label: "Competitors",
        href: `${BASE}/competitors`,
        icon: Trophy,
      },
      {
        label: "Brand Trust",
        href: `${BASE}/brand-trust`,
        icon: HeartHandshake,
      },
      {
        label: "Pipeline",
        href: `${BASE}/pipeline`,
        icon: Kanban,
        badge: counts?.pipeline,
      },
      {
        label: "Action Center",
        href: `${BASE}/action-center`,
        icon: ListTodo,
        badge: counts?.actionCenter,
      },
    ],
    [counts]
  );

  const reporting: NavItem[] = useMemo(
    () => [
      {
        label: "Reports",
        href: `${BASE}/reports`,
        icon: BarChart3,
      },
      {
        label: "Trends",
        href: `${BASE}/trends`,
        icon: TrendingUp,
      },
    ],
    []
  );

  const setup: NavItem[] = useMemo(
    () => [
      {
        label: "Tracked Topics",
        href: `${BASE}/tracked-topics`,
        icon: Radar,
      },
      {
        label: "Projects",
        href: `${BASE}/projects`,
        icon: FolderKanban,
      },
      {
        label: "Team",
        href: `${BASE}/team`,
        icon: Users,
      },
      {
        label: "Billing",
        href: `${BASE}/billing`,
        icon: CreditCard,
      },
      {
        label: "Settings",
        href: `${BASE}/settings`,
        icon: Settings,
      },
    ],
    []
  );

  return (
    <aside className="h-screen w-[280px] shrink-0 border-r border-black/5 bg-[#f6f6f6]">
      <div className="flex h-full flex-col px-4 py-5">
        <div className="flex items-center gap-3 px-2">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#111] text-[15px] font-semibold text-white ring-1 ring-black/10">
            B
          </div>

          <div className="min-w-0">
            <div className="truncate text-[14px] font-semibold tracking-[-0.01em] text-[#111]">
              {brand}
            </div>

            <div className="truncate text-[12.5px] tracking-[-0.005em] text-[#6b7280]">
              Reddit growth workspace
            </div>
          </div>
        </div>

        <nav className="mt-6 flex-1 space-y-6 overflow-y-auto pr-1">
          <NavSection
            label="Main"
            items={main}
            pathname={pathname}
          />

          <NavSection
            label="Reporting"
            items={reporting}
            pathname={pathname}
          />

          <NavSection
            label="Setup"
            items={setup}
            pathname={pathname}
          />
        </nav>
      </div>
    </aside>
  );
}