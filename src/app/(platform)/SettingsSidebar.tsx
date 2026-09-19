"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ArrowLeft,
  Bell,
  Bot,
  CreditCard,
  ListFilter,
  ListTodo,
  Plug,
  Settings,
  UserRound,
  Users,
  type LucideIcon,
} from "lucide-react";
import { onAuthStateChanged } from "firebase/auth";
import { doc, getDoc } from "firebase/firestore";

import { auth, db } from "@/lib/firebaseClient";

type SettingsItem = {
  label: string;
  href: string;
  icon: LucideIcon;
  exact?: boolean;
  adminOnly?: boolean;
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
        href: "/settings/account",
        icon: UserRound,
        exact: true,
      },
      {
        label: "Notifications",
        href: "/settings/notifications",
        icon: Bell,
      },

       {
        label: "Integrations",
        href: "/settings/integrations",
        icon: Plug,
      },

        {
        label: "Credit Usage",
        href: "/settings/credit-usage",
        icon: Bot,
      },

      
    ],
  },
  {
    label: "Workspace",
    items: [
      {
        label: "Knowledge",
        href: "/settings/knowledge",
        icon: Settings,
      },
      {
        label: "Team Members",
        href: "/settings/team-members",
        icon: Users,
      },

      {
        label: "Billing",
        href: "/settings/billing",
        icon: CreditCard,
        adminOnly: true,
      },

   
    ],
  },
];

const ORGANISATION_ID_KEY = "bantico.signup.organisationId";
const WORKSPACE_ID_KEY = "bantico.signup.workspaceId";
const SIGNUP_STORAGE_KEY = "bantico_signup_draft";

type WorkspaceIds = {
  organisationId: string;
  workspaceId: string;
};

function cleanStoredId(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function readStoredWorkspaceIds(): WorkspaceIds {
  if (typeof window === "undefined") {
    return {
      organisationId: "",
      workspaceId: "",
    };
  }

  let organisationId = "";
  let workspaceId = "";

  try {
    organisationId =
      window.sessionStorage.getItem(ORGANISATION_ID_KEY)?.trim() ||
      window.localStorage.getItem("banticoOrganisationId")?.trim() ||
      window.localStorage.getItem("organisationId")?.trim() ||
      "";

    workspaceId =
      window.sessionStorage.getItem(WORKSPACE_ID_KEY)?.trim() ||
      window.localStorage.getItem("bantico:selectedWorkspaceId")?.trim() ||
      window.localStorage.getItem("workspaceId")?.trim() ||
      "";

    if (!organisationId || !workspaceId) {
      const rawDraft =
        window.sessionStorage.getItem(SIGNUP_STORAGE_KEY);

      if (rawDraft) {
        const draft = JSON.parse(rawDraft) as {
          organisationId?: unknown;
          workspaceId?: unknown;
        };

        organisationId =
          organisationId ||
          cleanStoredId(draft.organisationId);

        workspaceId =
          workspaceId ||
          cleanStoredId(draft.workspaceId);
      }
    }
  } catch {
    // Storage should never break the settings sidebar.
  }

  return {
    organisationId,
    workspaceId,
  };
}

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

function useCanManageBilling() {
  const [canManageBilling, setCanManageBilling] = useState(false);
  const [roleReady, setRoleReady] = useState(false);

  useEffect(() => {
    let cancelled = false;

    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (!user) {
        if (!cancelled) {
          setCanManageBilling(false);
          setRoleReady(true);
        }
        return;
      }

      if (!cancelled) {
        // Keep Billing hidden while we resolve the role.
        setCanManageBilling(false);
        setRoleReady(false);
      }

      try {
        const { organisationId, workspaceId } =
          readStoredWorkspaceIds();

        if (!organisationId || !workspaceId) {
          if (!cancelled) {
            setCanManageBilling(false);
            setRoleReady(true);
          }
          return;
        }

        const memberSnapshot = await getDoc(
          doc(
            db,
            "Organisation",
            organisationId,
            "WorkSpace",
            workspaceId,
            "People",
            user.uid,
          ),
        );

        if (!memberSnapshot.exists()) {
          if (!cancelled) {
            setCanManageBilling(false);
            setRoleReady(true);
          }
          return;
        }

        const memberData =
          memberSnapshot.data() as Record<string, unknown>;

        const role =
          typeof memberData.role === "string"
            ? memberData.role.trim().toLowerCase()
            : "";

        // Owner should always retain billing access.
        const allowed =
          role === "admin" || role === "owner";

        if (!cancelled) {
          setCanManageBilling(allowed);
          setRoleReady(true);
        }
      } catch {
        if (!cancelled) {
          setCanManageBilling(false);
          setRoleReady(true);
        }
      }
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  return {
    canManageBilling,
    roleReady,
  };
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
  onBillingClick,
  billingLoading,
}: {
  item: SettingsItem;
  active: boolean;
  onBillingClick?: () => void;
  billingLoading?: boolean;
}) {
  const Icon = item.icon;

  const className = [
    "group flex h-[32px] w-full min-w-0 items-center gap-[8px] rounded-[6px] px-[7px]",
    "text-[13px] font-[450] transition-colors duration-100",
    active
      ? "bg-[#fff] text-[#272727]"
      : "text-[#4D4D4D] hover:bg-black/[0.045] hover:text-[#272727]",
  ].join(" ");

  const content = (
    <>
      <span className="flex h-[20px] w-[20px] shrink-0 items-center justify-center">
        <Icon
          className={[
            "h-[16px] w-[16px]",
            active ? "text-[#303030]" : "text-[#5D5D5D]",
          ].join(" ")}
          strokeWidth={1.7}
        />
      </span>

      <span className="min-w-0 flex-1 truncate text-left leading-[18px]">
        {item.label}
      </span>
    </>
  );

  if (item.label === "Billing") {
    return (
      <button
        type="button"
        onClick={onBillingClick}
        disabled={billingLoading}
        className={`${className} disabled:cursor-wait disabled:opacity-65`}
      >
        {content}
      </button>
    );
  }

  return (
    <Link
      href={item.href}
      aria-current={active ? "page" : undefined}
      className={className}
    >
      {content}
    </Link>
  );
}

export default function SettingsSidebar() {
  const pathname = usePathname() || "/settings";
  const shellTopPx = useShellTopPx();

  const isAdminSettingsRoute =
    pathname === "/admin/settings" ||
    pathname.startsWith("/admin/settings/");

  const settingsRoute = (href: string) =>
    isAdminSettingsRoute
      ? href.replace(/^\/settings/, "/admin/settings")
      : href;

  const backHref = isAdminSettingsRoute
    ? "/admin/dashboard"
    : "/dashboard";
  const { canManageBilling, roleReady } =
    useCanManageBilling();
  const [billingLoading, setBillingLoading] =
    useState(false);

  async function openStripeBillingPortal() {
    if (billingLoading || !canManageBilling) {
      return;
    }

    setBillingLoading(true);

    try {
      const user = auth.currentUser;

      if (!user) {
        throw new Error(
          "You must be signed in to manage billing.",
        );
      }

      const {
        organisationId,
        workspaceId,
      } = readStoredWorkspaceIds();

      if (!organisationId || !workspaceId) {
        throw new Error(
          "Bantico could not resolve your current workspace.",
        );
      }

      const projectId =
        typeof auth.app.options.projectId === "string"
          ? auth.app.options.projectId.trim()
          : "";

      const explicitUrl =
        process.env
          .NEXT_PUBLIC_CREATE_STRIPE_PORTAL_SESSION_URL
          ?.trim() || "";

      const endpoint =
        explicitUrl ||
        (projectId
          ? `https://europe-west3-${projectId}.cloudfunctions.net/createStripePortalSession`
          : "");

      if (!endpoint) {
        throw new Error(
          "Stripe billing function URL could not be resolved.",
        );
      }

      const idToken =
        await user.getIdToken(true);

      const response =
        await fetch(endpoint, {
          method: "POST",
          headers: {
            "Content-Type":
              "application/json",
            Authorization:
              `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            organisationId,
            workspaceId,
            returnUrl:
              `${window.location.origin}${backHref}`,
          }),
        });

      const result =
        await response
          .json()
          .catch(() => null);

      if (!response.ok) {
        throw new Error(
          result?.error ||
            result?.message ||
            "Could not open Stripe billing.",
        );
      }

      const url =
        typeof result?.url === "string"
          ? result.url.trim()
          : "";

      if (!url) {
        throw new Error(
          "Stripe did not return a billing portal URL.",
        );
      }

      window.location.assign(url);
    } catch (error) {
      console.error(
        "Could not open Stripe billing portal:",
        error,
      );

      window.alert(
        error instanceof Error
          ? error.message
          : "Could not open billing. Please try again.",
      );

      setBillingLoading(false);
    }
  }

  const visibleSections = useMemo(
    () =>
      SETTINGS_SECTIONS.map((section) => ({
        ...section,
        items: section.items
          .filter((item) => {
            if (!item.adminOnly) return true;

            // No flash of Billing for non-admin users while role loads.
            return roleReady && canManageBilling;
          })
          .map((item) => ({
            ...item,
            href: settingsRoute(item.href),
          })),
      })),
    [canManageBilling, roleReady, isAdminSettingsRoute],
  );

  return (
    <>
      <aside
        aria-label="Settings sidebar"
        className="fixed left-0 z-[60] hidden w-[250px] flex-col border-r border-[#E7E7E7] bg-[#fff] md:flex"
        style={{
          top: `${shellTopPx}px`,
          bottom: 0,
        }}
      >
        <div className="flex h-[44px] shrink-0 items-center px-[8px]">
          <Link
            href={backHref}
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
            {visibleSections.map((section) => (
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
                      onBillingClick={
                        item.label === "Billing"
                          ? () => {
                              void openStripeBillingPortal();
                            }
                          : undefined
                      }
                      billingLoading={
                        item.label === "Billing"
                          ? billingLoading
                          : false
                      }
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
          href={backHref}
          className="inline-flex h-[30px] items-center gap-2 rounded-[6px] px-2 text-[13px] font-medium text-[#404040] hover:bg-black/[0.045]"
        >
          <ArrowLeft
            className="h-[16px] w-[16px]"
            strokeWidth={1.7}
          />
          Settings
        </Link>
      </div>
    </>
  );
}
