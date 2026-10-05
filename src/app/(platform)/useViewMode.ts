// src/app/(platform)/useViewMode.ts
"use client";

/*
 * Admin / Customer view toggle.
 *
 * - Real customers always get the customer view.
 * - Bantico internal admins get the admin tools, and can flip to
 *   "Customer" in the sidebar to see exactly what the customer sees.
 *
 * The choice is remembered per browser and shared live across every page
 * and component that uses this hook (sidebar, Leads page, lead panel…).
 */

import { useCallback, useEffect, useState } from "react";
import { useWorkspace } from "./WorkspaceContext";

const STORAGE_KEY = "bantico:view-as-customer";
const CHANGE_EVENT = "bantico:view-mode-change";

function readStoredViewAsCustomer() {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

export function useViewMode() {
  const { isInternalAdmin } = useWorkspace();
  const [storedViewAsCustomer, setStoredViewAsCustomer] = useState(false);

  useEffect(() => {
    setStoredViewAsCustomer(readStoredViewAsCustomer());

    const sync = () => setStoredViewAsCustomer(readStoredViewAsCustomer());

    window.addEventListener(CHANGE_EVENT, sync);
    window.addEventListener("storage", sync);

    return () => {
      window.removeEventListener(CHANGE_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const setViewAsCustomer = useCallback((next: boolean) => {
    try {
      window.localStorage.setItem(STORAGE_KEY, next ? "true" : "false");
    } catch {
      // Still switch for this session even if storage is blocked.
    }

    setStoredViewAsCustomer(next);
    window.dispatchEvent(new Event(CHANGE_EVENT));
  }, []);

  const isAdmin = Boolean(isInternalAdmin);

  return {
    /** Only Bantico admins see the toggle. */
    canToggle: isAdmin,
    /** Admin is currently previewing the customer experience. */
    viewAsCustomer: isAdmin && storedViewAsCustomer,
    /** Show internal controls (autopilot, queues, debug, per-lead actions). */
    showAdminTools: isAdmin && !storedViewAsCustomer,
    setViewAsCustomer,
  };
}