


"use client";

import React, { useEffect, useRef, useState } from "react";

import { PlatformChromeProvider } from "./PlatformChromeContext";
import BanticoSidebarShell from "./BanticoSidebarShell";
import { usePathname } from "next/navigation";


function PlatformShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const mainRef = useRef<HTMLElement | null>(null);
  const previousPathnameRef = useRef<string | null>(null);
  const [sidebarWidth, setSidebarWidth] = useState(250);

  useEffect(() => {
    const previousPathname = previousPathnameRef.current;
    previousPathnameRef.current = pathname;

    if (!pathname) return;

    const isInitialLoad = previousPathname === null;
    const routeActuallyChanged =
      previousPathname !== null && previousPathname !== pathname;

    if (!isInitialLoad && !routeActuallyChanged) return;


    const resetScroll = () => {
      if (mainRef.current) {
        mainRef.current.scrollTo({
          top: 0,
          left: 0,
          behavior: "auto",
        });
      }

      const customScrollTargets = document.querySelectorAll(
        "[data-platform-scroll], [data-dashboard-scroll], [data-page-scroll], [data-scroll-container]"
      );

      customScrollTargets.forEach((node) => {
        const element = node as HTMLElement;
        element.scrollTop = 0;
        element.scrollLeft = 0;
      });
    };

    resetScroll();

    const frame = window.requestAnimationFrame(resetScroll);
    const timeout = window.setTimeout(resetScroll, 80);

    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timeout);
    };
  }, [pathname]);

  useEffect(() => {
    let resizeObserver: ResizeObserver | null = null;
    let observedSidebar: HTMLElement | null = null;

    const updateSidebarWidth = () => {
      const sidebar = Array.from(
        document.querySelectorAll<HTMLElement>("aside"),
      ).find((element) => {
        const styles = window.getComputedStyle(element);
        const rect = element.getBoundingClientRect();

        return (
          styles.position === "fixed" &&
          rect.left <= 1 &&
          rect.width > 0
        );
      });

      if (!sidebar) {
        setSidebarWidth(0);
        return;
      }

      if (sidebar !== observedSidebar) {
        resizeObserver?.disconnect();
        observedSidebar = sidebar;

        resizeObserver = new ResizeObserver(() => {
          const nextWidth = Math.round(
            sidebar.getBoundingClientRect().width,
          );

          setSidebarWidth(nextWidth);
        });

        resizeObserver.observe(sidebar);
      }

      setSidebarWidth(
        Math.round(sidebar.getBoundingClientRect().width),
      );
    };

    updateSidebarWidth();

    const mutationObserver = new MutationObserver(
      updateSidebarWidth,
    );

    mutationObserver.observe(document.body, {
      childList: true,
      subtree: true,
    });

    window.addEventListener("resize", updateSidebarWidth);

    return () => {
      resizeObserver?.disconnect();
      mutationObserver.disconnect();
      window.removeEventListener(
        "resize",
        updateSidebarWidth,
      );
    };
  }, []);

  return (
    <div className="bantico-square-shell h-screen min-h-0 overflow-hidden bg-white text-[#252525]">
      <style jsx global>{`
        html,
        body {
          background-color: #ffffff;
        }

        .bantico-square-shell,
        .bantico-square-shell *,
        .bantico-square-shell *::before,
        .bantico-square-shell *::after,
        [role="dialog"],
        [role="dialog"] *,
        [role="dialog"] *::before,
        [role="dialog"] *::after,
        [data-radix-popper-content-wrapper],
        [data-radix-popper-content-wrapper] *,
        [data-radix-popper-content-wrapper] *::before,
        [data-radix-popper-content-wrapper] *::after {
         
        }
      `}</style>

      <BanticoSidebarShell />

      <main
        ref={mainRef}
        data-platform-scroll
        className={[
          "h-full min-h-0 min-w-0 overflow-x-hidden overflow-y-auto overscroll-y-contain bg-white pt-[48px] md:pt-0",
          "transition-[margin-left] duration-[220ms] ease-[cubic-bezier(0.16,1,0.3,1)]",
          "md:ml-[var(--bantico-sidebar-width)]",
        ].join(" ")}
        style={
          {
            WebkitOverflowScrolling: "touch",
            willChange: "margin-left",
            backgroundColor: "#ffffff",
            ["--bantico-sidebar-width" as string]: `${sidebarWidth}px`,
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
      <PlatformShell>{children}</PlatformShell>
    </PlatformChromeProvider>
  );
}