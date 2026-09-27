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
import SettingsSidebar from "./SettingsSidebar";
import SubscriptionAccessGate from "./SubscriptionAccessGate";

const DESKTOP_BREAKPOINT = 768;
const DEFAULT_DESKTOP_SIDEBAR_WIDTH = 48;
const SETTINGS_DESKTOP_SIDEBAR_WIDTH = 250;

function PlatformShell({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname =
    usePathname();

  /*
   * IMPORTANT:
   * Admin customer settings live under /admin/settings/*.
   * They must use the same SettingsSidebar as normal /settings/* pages.
   */
  const isSettingsRoute =
    pathname === "/settings" ||
    pathname?.startsWith(
      "/settings/",
    ) ||
    pathname === "/admin/settings" ||
    pathname?.startsWith(
      "/admin/settings/",
    );

  const mainRef =
    useRef<HTMLElement | null>(
      null,
    );

  const previousPathnameRef =
    useRef<string | null>(
      null,
    );

  const [
    sidebarWidth,
    setSidebarWidth,
  ] = useState(
    isSettingsRoute
      ? SETTINGS_DESKTOP_SIDEBAR_WIDTH
      : DEFAULT_DESKTOP_SIDEBAR_WIDTH,
  );

  /**
   * Reset the main page scroll
   * whenever the route changes.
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
   * Measure the real sidebar width
   * so the platform content always
   * sits directly beside it.
   */
  useLayoutEffect(() => {
    /**
     * The main platform layout always reserves ONLY the collapsed 48px rail.
     *
     * When MainSidebar expands to 13rem (hovered or pinned), it stays fixed
     * above the page as an overlay. It must never change this margin/width,
     * otherwise the entire platform jumps sideways.
     *
     * Settings is the one exception because it has its own permanent 250px
     * sidebar and should keep reserving that space.
     */
    const updateReservedSidebarWidth = () => {
      if (window.innerWidth < DESKTOP_BREAKPOINT) {
        setSidebarWidth(0);
        return;
      }

      setSidebarWidth(
        isSettingsRoute
          ? SETTINGS_DESKTOP_SIDEBAR_WIDTH
          : DEFAULT_DESKTOP_SIDEBAR_WIDTH,
      );
    };

    updateReservedSidebarWidth();

    window.addEventListener(
      "resize",
      updateReservedSidebarWidth,
      { passive: true },
    );

    return () => {
      window.removeEventListener(
        "resize",
        updateReservedSidebarWidth,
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
              --bantico-sidebar-width
            );

            width: calc(
              100% -
                var(
                  --bantico-sidebar-width
                )
            );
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
          "h-full min-h-0 min-w-0 overflow-x-hidden overflow-y-auto overscroll-y-contain bg-white pt-[48px] md:pt-0",
        ].join(" ")}
        style={
          {
            WebkitOverflowScrolling:
              "touch",

            backgroundColor:
              "#ffffff",

            [
              "--bantico-sidebar-width" as string
            ]: `${sidebarWidth}px`,
          } as React.CSSProperties
        }
      >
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
