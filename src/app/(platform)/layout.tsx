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
const DEFAULT_DESKTOP_SIDEBAR_WIDTH = 250;

function findDesktopSidebar(): HTMLElement | null {
  if (typeof document === "undefined") {
    return null;
  }

  // Prefer the real Bantico desktop sidebar marker.
  const markedSidebar =
    document.querySelector<HTMLElement>(
      '[data-bantico-desktop-sidebar="true"]',
    );

  if (markedSidebar) {
    return markedSidebar;
  }

  // Fallback for older sidebar versions and the settings sidebar.
  const sidebars = Array.from(
    document.querySelectorAll<HTMLElement>(
      "aside",
    ),
  );

  return (
    sidebars.find((element) => {
      const styles =
        window.getComputedStyle(
          element,
        );

      const rect =
        element.getBoundingClientRect();

      return (
        styles.position === "fixed" &&
        styles.display !== "none" &&
        styles.visibility !==
          "hidden" &&
        rect.left <= 1 &&
        rect.width > 0
      );
    }) ?? null
  );
}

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
    DEFAULT_DESKTOP_SIDEBAR_WIDTH,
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
    let activeSidebar:
      | HTMLElement
      | null = null;

    let sidebarResizeObserver:
      | ResizeObserver
      | null = null;

    let bodyMutationObserver:
      | MutationObserver
      | null = null;

    const setMeasuredWidth = (
      nextWidth: number,
    ) => {
      const safeWidth =
        window.innerWidth <
        DESKTOP_BREAKPOINT
          ? 0
          : Math.max(
              0,
              Math.round(
                nextWidth ||
                  DEFAULT_DESKTOP_SIDEBAR_WIDTH,
              ),
            );

      setSidebarWidth(
        (currentWidth) =>
          currentWidth === safeWidth
            ? currentWidth
            : safeWidth,
      );
    };

    const measure = () => {
      if (
        window.innerWidth <
        DESKTOP_BREAKPOINT
      ) {
        setMeasuredWidth(0);
        return;
      }

      const sidebar =
        findDesktopSidebar();

      if (!sidebar) {
        setMeasuredWidth(
          DEFAULT_DESKTOP_SIDEBAR_WIDTH,
        );
        return;
      }

      const rect =
        sidebar.getBoundingClientRect();

      setMeasuredWidth(
        rect.width,
      );
    };

    const attachToSidebar = () => {
      const nextSidebar =
        findDesktopSidebar();

      if (!nextSidebar) {
        activeSidebar = null;

        sidebarResizeObserver?.disconnect();

        sidebarResizeObserver =
          null;

        measure();

        return false;
      }

      if (
        activeSidebar ===
          nextSidebar &&
        sidebarResizeObserver
      ) {
        measure();

        return true;
      }

      activeSidebar =
        nextSidebar;

      sidebarResizeObserver?.disconnect();

      sidebarResizeObserver =
        new ResizeObserver(
          measure,
        );

      sidebarResizeObserver.observe(
        nextSidebar,
      );

      measure();

      return true;
    };

    attachToSidebar();

    bodyMutationObserver =
      new MutationObserver(() => {
        if (
          !activeSidebar ||
          !activeSidebar.isConnected
        ) {
          attachToSidebar();

          return;
        }

        measure();
      });

    bodyMutationObserver.observe(
      document.body,
      {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: [
          "class",
          "style",
        ],
      },
    );

    const frame =
      window.requestAnimationFrame(
        () => {
          attachToSidebar();
          measure();
        },
      );

    const settleTimer =
      window.setTimeout(
        () => {
          attachToSidebar();
          measure();
        },
        240,
      );

    window.addEventListener(
      "resize",
      measure,
      {
        passive: true,
      },
    );

    return () => {
      window.cancelAnimationFrame(
        frame,
      );

      window.clearTimeout(
        settleTimer,
      );

      window.removeEventListener(
        "resize",
        measure,
      );

      sidebarResizeObserver?.disconnect();

      bodyMutationObserver?.disconnect();
    };
  }, [pathname]);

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
          "transition-[margin-left,width] duration-[220ms] ease-[cubic-bezier(0.16,1,0.3,1)]",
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
