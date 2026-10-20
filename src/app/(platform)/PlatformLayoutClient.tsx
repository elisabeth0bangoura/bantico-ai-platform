"use client";

import React, {
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { usePathname } from "next/navigation";

import { PlatformChromeProvider } from "./PlatformChromeContext";
import { WorkspaceProvider } from "./WorkspaceContext";
import MainSidebar from "./MainSidebar";
import PlatformHeader from "./PlatformHeader";
import SettingsSidebar from "./SettingsSidebar";
import SubscriptionAccessGate from "./SubscriptionAccessGate";

const DESKTOP_BREAKPOINT = 768;

// MainSidebar is open by default on desktop (15.5rem, Serus width).
// It publishes its live width on <html> as --bantico-sidebar-width
// (248px open, 48px when the user collapses it).
const MAIN_DESKTOP_SIDEBAR_WIDTH = 248; // 15.5rem

const SETTINGS_DESKTOP_SIDEBAR_WIDTH = 250;

function PlatformShell({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();

  const mainRef =
    useRef<HTMLElement | null>(null);

  const previousPathnameRef =
    useRef<string | null>(null);

  const isCustomerSettingsRoute =
    pathname === "/settings" ||
    pathname?.startsWith("/settings/");

  const isAdminSettingsRoute =
    pathname === "/admin/settings" ||
    pathname?.startsWith(
      "/admin/settings/",
    );

  const isSettingsRoute =
    isCustomerSettingsRoute ||
    isAdminSettingsRoute;

  const [
    sidebarWidth,
    setSidebarWidth,
  ] = useState(
    isSettingsRoute
      ? SETTINGS_DESKTOP_SIDEBAR_WIDTH
      : MAIN_DESKTOP_SIDEBAR_WIDTH,
  );

  /**
   * Reset page scroll when route changes.
   */
  useEffect(() => {
    const previousPathname =
      previousPathnameRef.current;

    previousPathnameRef.current =
      pathname;

    if (
      !pathname ||
      previousPathname === pathname
    ) {
      return;
    }

    const resetScroll = () => {
      const main =
        mainRef.current;

      main?.scrollTo({
        top: 0,
        left: 0,
        behavior: "auto",
      });

      main
        ?.querySelectorAll<HTMLElement>(
          [
            "[data-dashboard-scroll]",
            "[data-page-scroll]",
            "[data-scroll-container]",
            "[data-pipeline-board-scroll]",
          ].join(", "),
        )
        .forEach((element) => {
          element.scrollTop = 0;
          element.scrollLeft = 0;
        });
    };

    resetScroll();

    const frame =
      window.requestAnimationFrame(
        resetScroll,
      );

    const settleTimer =
      window.setTimeout(
        resetScroll,
        240,
      );

    return () => {
      window.cancelAnimationFrame(
        frame,
      );

      window.clearTimeout(
        settleTimer,
      );
    };
  }, [pathname]);

  /**
   * Reserve the FULL sidebar width.
   *
   * MainSidebar:
   * 248px / 15.5rem (48px when collapsed — value comes from MainSidebar)
   *
   * SettingsSidebar:
   * 250px
   *
   * Mobile:
   * no reserved horizontal space.
   */
  useLayoutEffect(() => {
    const updateSidebarWidth = () => {
      if (
        window.innerWidth <
        DESKTOP_BREAKPOINT
      ) {
        setSidebarWidth(0);
        return;
      }

      setSidebarWidth(
        isSettingsRoute
          ? SETTINGS_DESKTOP_SIDEBAR_WIDTH
          : MAIN_DESKTOP_SIDEBAR_WIDTH,
      );
    };

    updateSidebarWidth();

    window.addEventListener(
      "resize",
      updateSidebarWidth,
      {
        passive: true,
      },
    );

    return () => {
      window.removeEventListener(
        "resize",
        updateSidebarWidth,
      );
    };
  }, [isSettingsRoute]);

  return (
    <div className="bantico-square-shell h-screen min-h-0 overflow-hidden bg-white text-[#252525]">
      <style jsx global>{`
        html,
        body {
          background-color: #ffffff;
        }

        .bantico-platform-main {
          width: 100%;
          margin-left: 0;
        }

        @media (min-width: 768px) {
          .bantico-platform-main {
            margin-left: var(
              --bantico-sidebar-width,
              ${MAIN_DESKTOP_SIDEBAR_WIDTH}px
            );

            width: calc(
              100% -
                var(
                  --bantico-sidebar-width,
                  ${MAIN_DESKTOP_SIDEBAR_WIDTH}px
                )
            );

            transition:
              margin-left 150ms ease,
              width 150ms ease;
          }
        }
      `}</style>

      <Suspense fallback={null}>
        {isSettingsRoute ? (
          <SettingsSidebar />
        ) : (
          <MainSidebar />
        )}
      </Suspense>

      <main
        ref={mainRef}
        data-platform-scroll
        className={[
          "bantico-platform-main",
          "h-full min-h-0 min-w-0",
          "overflow-x-hidden overflow-y-auto",
          "overscroll-y-contain",
          "bg-white",
          "pt-[48px] md:pt-0",
        ].join(" ")}
        style={
          {
            WebkitOverflowScrolling:
              "touch",

            backgroundColor:
              "#ffffff",

            // Settings (250px) and mobile (0) are fixed here. On the main
            // platform, inherit the live width MainSidebar sets on <html>,
            // so collapsing the sidebar gives the page the space back.
            ...(isSettingsRoute || sidebarWidth === 0
              ? {
                  [
                    "--bantico-sidebar-width" as string
                  ]: `${sidebarWidth}px`,
                }
              : {}),
          } as React.CSSProperties
        }
      >
        {isSettingsRoute ? null : <PlatformHeader />}
        {children}
      </main>
    </div>
  );
}

export default function PlatformLayoutClient({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <PlatformChromeProvider>
      <SubscriptionAccessGate>
        <WorkspaceProvider>
          <PlatformShell>
            {children}
          </PlatformShell>
        </WorkspaceProvider>
      </SubscriptionAccessGate>
    </PlatformChromeProvider>
  );
}