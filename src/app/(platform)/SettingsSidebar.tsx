"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ArrowLeft,
  Bell,
  Bot,
  Braces,
  Calendar,
  CreditCard,
  Database,
  GitBranch,
  KeyRound,
  ListFilter,
  ListTodo,
  Lock,
  Mail,
  Plug,
  Settings,
  Upload,
  UserRound,
  Users,
  Video,
  Workflow,
  type LucideIcon,
} from "lucide-react";

type SettingsItem = {
  label: string;
  href: string;
  icon: LucideIcon;
  exact?: boolean;
};

type SettingsSection = {
  label: string;
  items: SettingsItem[];
};

const SETTINGS_SECTIONS: SettingsSection[] = [
  {
    label: "Account",
    items: [
      {
        label: "Settings",
        href: "/settings",
        icon: UserRound,
        exact: true,
      },
      {
        label: "Mail and Calendar",
        href: "/settings/mail-and-calendar",
        icon: Mail,
      },
      {
        label: "Notifications",
        href: "/settings/notifications",
        icon: Bell,
      },
      {
        label: "Recording",
        href: "/settings/recording",
        icon: Video,
      },
      {
        label: "Agent",
        href: "/settings/agent",
        icon: Bot,
      },
      {
        label: "Connectors",
        href: "/settings/connectors",
        icon: GitBranch,
      },
      {
        label: "Security",
        href: "/settings/security",
        icon: Lock,
      },
    ],
  },
  {
    label: "Workspace",
    items: [
      {
        label: "General",
        href: "/settings/general",
        icon: Settings,
      },
      {
        label: "Team Members",
        href: "/settings/team-members",
        icon: Users,
      },
      /*{
        label: "Meetings",
        href: "/settings/meetings",
        icon: Calendar,
      },*/

      {
        label: "Pipeline Stages",
        href: "/settings/pipeline-stages",
        icon: ListFilter,
      },
      {
        label: "Tasks",
        href: "/settings/tasks",
        icon: ListTodo,
      },
     /* {
        label: "Workflows",
        href: "/settings/workflows",
        icon: Workflow,
      },*/
      /*{
        label: "Import history",
        href: "/settings/import-history",
        icon: Upload,
      },*/
      {
        label: "Billing",
        href: "/settings/billing",
        icon: CreditCard,
      },
      {
        label: "Integrations",
        href: "/settings/integrations",
        icon: Plug,
      },
     /*{
        label: "API keys",
        href: "/settings/api-keys",
        icon: KeyRound,
      },*/
     /* {
        label: "Secrets",
        href: "/settings/secrets",
        icon: Braces,
      },*/
    ],
  },
];

function getShellTopPx() {
  if (typeof window === "undefined") return 0;

  const banner = document.querySelector(
    ".top-level-banners",
  ) as HTMLElement | null;

  if (!banner) return 0;

  const style = window.getComputedStyle(banner);
  const rect = banner.getBoundingClientRect();

  const visible =
    style.display !== "none" &&
    style.visibility !== "hidden" &&
    rect.height > 0 &&
    rect.bottom > 0;

  return visible ? Math.max(0, Math.ceil(rect.bottom)) : 0;
}

function useShellTopPx() {
  const [topPx, setTopPx] = useState(0);

  useEffect(() => {
    let frame = 0;

    const measure = () => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        setTopPx(getShellTopPx());
      });
    };

    measure();

    window.addEventListener("resize", measure);
    window.addEventListener("orientationchange", measure);

    const banner = document.querySelector(".top-level-banners");
    const observer =
      banner instanceof HTMLElement ? new ResizeObserver(measure) : null;

    observer?.observe(banner as HTMLElement);

    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", measure);
      window.removeEventListener("orientationchange", measure);
      observer?.disconnect();
    };
  }, []);

  return topPx;
}

function isItemActive(
  pathname: string,
  item: SettingsItem,
) {
  if (item.exact) return pathname === item.href;

  return (
    pathname === item.href ||
    pathname.startsWith(`${item.href}/`)
  );
}

function SettingsSidebarItem({
  item,
  active,
}: {
  item: SettingsItem;
  active: boolean;
}) {
  const Icon = item.icon;

  return (
    <Link
      href={item.href}
      aria-current={active ? "page" : undefined}
      className={[
        "group flex h-[32px] w-full min-w-0 items-center gap-[8px] rounded-[6px] px-[7px]",
        "text-[13px] font-[450] transition-colors duration-100",
        active
          ? "bg-[#E7E7E5] text-[#272727]"
          : "text-[#4D4D4D] hover:bg-black/[0.045] hover:text-[#272727]",
      ].join(" ")}
    >
      <span className="flex h-[20px] w-[20px] shrink-0 items-center justify-center">
        <Icon
          className={[
            "h-[16px] w-[16px]",
            active ? "text-[#303030]" : "text-[#5D5D5D]",
          ].join(" ")}
          strokeWidth={1.7}
        />
      </span>

      <span className="min-w-0 flex-1 truncate leading-[18px]">
        {item.label}
      </span>
    </Link>
  );
}

export default function SettingsSidebar() {
  const pathname = usePathname() || "/settings";
  const shellTopPx = useShellTopPx();

  return (
    <>
      <aside
        aria-label="Settings sidebar"
        className="fixed left-0 z-[60] hidden w-[250px] flex-col border-r border-[#E7E7E7] bg-[#F4F4F3] md:flex"
        style={{
          top: `${shellTopPx}px`,
          bottom: 0,
        }}
      >
        <div className="flex h-[44px] shrink-0 items-center px-[8px]">
          <Link
            href="/discover"
            className="inline-flex h-[28px] min-w-0 items-center gap-[7px] rounded-[6px] px-[6px] text-[13px] font-medium text-[#4D4D4D] transition-colors hover:bg-black/[0.045] hover:text-[#272727]"
          >
            <ArrowLeft
              className="h-[16px] w-[16px] shrink-0"
              strokeWidth={1.7}
            />
            <span className="truncate">Settings</span>
          </Link>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-[8px] pb-[14px] pt-[5px]">
          <div className="flex flex-col gap-[18px]">
            {SETTINGS_SECTIONS.map((section) => (
              <section key={section.label}>
                <div className="flex h-[20px] items-center px-[10px]">
                  <span className="truncate text-[11px] font-medium text-[#777777]">
                    {section.label}
                  </span>
                </div>

                <nav
                  aria-label={`${section.label} settings`}
                  className="mt-[2px] flex flex-col gap-px"
                >
                  {section.items.map((item) => (
                    <SettingsSidebarItem
                      key={item.href}
                      item={item}
                      active={isItemActive(pathname, item)}
                    />
                  ))}
                </nav>
              </section>
            ))}
          </div>
        </div>
      </aside>

      <div className="fixed left-0 right-0 top-0 z-[70] flex h-[48px] items-center border-b border-[#E7E7E7] bg-[#F4F4F3] px-3 md:hidden">
        <Link
          href="/discover"
          className="inline-flex h-[30px] items-center gap-2 rounded-[6px] px-2 text-[13px] font-medium text-[#404040] hover:bg-black/[0.045]"
        >
          <ArrowLeft className="h-[16px] w-[16px]" strokeWidth={1.7} />
          Settings
        </Link>
      </div>
    </>
  );
}
