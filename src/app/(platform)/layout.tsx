"use client";

import React, { Suspense, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";

import { PlatformChromeProvider } from "./PlatformChromeContext";
import BanticoSidebarShell from "./BanticoSidebarShell";
import CustomerSupportWidget from "./BanticoCostumerSupport/CustomerSupportWidget";

function findDesktopSidebar(): HTMLElement | null {
  const sidebars = Array.from(document.querySelectorAll<HTMLElement>("aside"));

  return (
    sidebars.find((element) => {
      const styles = window.getComputedStyle(element);
      const rect = element.getBoundingClientRect();

      return (
        styles.position === "fixed" &&
        rect.left <= 1 &&
        rect.width > 0
      );
    }) ?? null
  );
}

function PlatformShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const mainRef = useRef<HTMLElement | null>(null);
  const previousPathnameRef = useRef<string | null>(null);
  const [sidebarWidth, setSidebarWidth] = useState(250);

  useEffect(() => {
    const previousPathname = previousPathnameRef.current;
    previousPathnameRef.current = pathname;

    if (!pathname || previousPathname === pathname) return;

    const frame = window.requestAnimationFrame(() => {
      const main = mainRef.current;

      main?.scrollTo({
        top: 0,
        left: 0,
        behavior: "auto",
      });

      main
        ?.querySelectorAll<HTMLElement>(
          "[data-dashboard-scroll], [data-page-scroll], [data-scroll-container]",
        )
        .forEach((element) => {
          element.scrollTop = 0;
          element.scrollLeft = 0;
        });
    });

    return () => window.cancelAnimationFrame(frame);
  }, [pathname]);

  useEffect(() => {
    const sidebar = findDesktopSidebar();

    if (!sidebar) {
      setSidebarWidth(250);
      return;
    }

    const updateSidebarWidth = () => {
      const nextWidth = Math.round(sidebar.getBoundingClientRect().width);

      setSidebarWidth((currentWidth) =>
        currentWidth === nextWidth ? currentWidth : nextWidth,
      );
    };

    updateSidebarWidth();

    const resizeObserver = new ResizeObserver(updateSidebarWidth);
    resizeObserver.observe(sidebar);

    window.addEventListener("resize", updateSidebarWidth, {
      passive: true,
    });

    return () => {
      resizeObserver.disconnect();
      window.removeEventListener("resize", updateSidebarWidth);
    };
  }, []);

  return (
    <div className="bantico-square-shell h-screen min-h-0 overflow-hidden bg-white text-[#252525]">
      <style jsx global>{`
        html,
        body {
          background-color: #ffffff;
        }
      `}</style>

     <Suspense fallback={null}>
        <BanticoSidebarShell />
    </Suspense>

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
            backgroundColor: "#ffffff",
            ["--bantico-sidebar-width" as string]: `${sidebarWidth}px`,
          } as React.CSSProperties
        }
      >
        {children}
      </main>

      <CustomerSupportWidget />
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