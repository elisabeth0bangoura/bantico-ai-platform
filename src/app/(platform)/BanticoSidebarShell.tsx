"use client";

import { usePathname } from "next/navigation";

import MainSidebar from "./MainSidebar";
import SettingsSidebar from "./SettingsSidebar";

export default function BanticoSidebarShell() {
  const pathname = usePathname() || "";

  const isSettingsPage =
    pathname === "/settings" ||
    pathname.startsWith("/settings/");

  return isSettingsPage ? (
    <SettingsSidebar />
  ) : (
    <MainSidebar />
  );
}