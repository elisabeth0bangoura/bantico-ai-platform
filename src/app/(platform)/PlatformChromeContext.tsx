// PlatformChromeContext.tsx


"use client";

import React, { createContext, useContext, useMemo, useState } from "react";

export type InfoPanelType = "country" | "referrer" | "pages" | null;

type ProjectShape = {
  id?: string | null;
  [key: string]: unknown;
} | null;

type PlatformChromeContextValue = {
  infoPanelOpen: boolean;
  setInfoPanelOpen: React.Dispatch<React.SetStateAction<boolean>>;

  infoPanelType: InfoPanelType;
  setInfoPanelType: React.Dispatch<React.SetStateAction<InfoPanelType>>;

  // shared panel identity
  panelUserId: string | null;
  setPanelUserId: React.Dispatch<React.SetStateAction<string | null>>;

  panelProjectId: string | null;
  setPanelProjectId: React.Dispatch<React.SetStateAction<string | null>>;

  // project state used across dashboard/globe/category/right panels
  projectId: string | null;
  setProjectId: React.Dispatch<React.SetStateAction<string | null>>;

  selectedProjectId: string | null;
  setSelectedProjectId: React.Dispatch<React.SetStateAction<string | null>>;

  currentProjectId: string | null;
  setCurrentProjectId: React.Dispatch<React.SetStateAction<string | null>>;

  activeProjectId: string | null;
  setActiveProjectId: React.Dispatch<React.SetStateAction<string | null>>;

  project: ProjectShape;
  setProject: React.Dispatch<React.SetStateAction<ProjectShape>>;

  // pages panel
  selectedPage: string | null;
  setSelectedPage: React.Dispatch<React.SetStateAction<string | null>>;

  // country panel
  selectedCountry: string | null;
  setSelectedCountry: React.Dispatch<React.SetStateAction<string | null>>;

  selectedCountryCode: string | null;
  setSelectedCountryCode: React.Dispatch<React.SetStateAction<string | null>>;

  // referrer panel
  selectedReferrer: string | null;
  setSelectedReferrer: React.Dispatch<React.SetStateAction<string | null>>;
};

const PlatformChromeContext =
  createContext<PlatformChromeContextValue | null>(null);

export function PlatformChromeProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [infoPanelOpen, setInfoPanelOpen] = useState(false);
  const [infoPanelType, setInfoPanelType] = useState<InfoPanelType>(null);

  const [panelUserId, setPanelUserId] = useState<string | null>(null);
  const [panelProjectId, setPanelProjectId] = useState<string | null>(null);

  const [projectId, setProjectId] = useState<string | null>(null);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(
    null
  );
  const [currentProjectId, setCurrentProjectId] = useState<string | null>(null);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [project, setProject] = useState<ProjectShape>(null);

  const [selectedPage, setSelectedPage] = useState<string | null>(null);

  const [selectedCountry, setSelectedCountry] = useState<string | null>(null);
  const [selectedCountryCode, setSelectedCountryCode] = useState<string | null>(
    null
  );

  const [selectedReferrer, setSelectedReferrer] = useState<string | null>(null);

  const value = useMemo(
    () => ({
      infoPanelOpen,
      setInfoPanelOpen,

      infoPanelType,
      setInfoPanelType,

      panelUserId,
      setPanelUserId,

      panelProjectId,
      setPanelProjectId,

      projectId,
      setProjectId,

      selectedProjectId,
      setSelectedProjectId,

      currentProjectId,
      setCurrentProjectId,

      activeProjectId,
      setActiveProjectId,

      project,
      setProject,

      selectedPage,
      setSelectedPage,

      selectedCountry,
      setSelectedCountry,

      selectedCountryCode,
      setSelectedCountryCode,

      selectedReferrer,
      setSelectedReferrer,
    }),
    [
      infoPanelOpen,
      infoPanelType,
      panelUserId,
      panelProjectId,
      projectId,
      selectedProjectId,
      currentProjectId,
      activeProjectId,
      project,
      selectedPage,
      selectedCountry,
      selectedCountryCode,
      selectedReferrer,
    ]
  );

  return (
    <PlatformChromeContext.Provider value={value}>
      {children}
    </PlatformChromeContext.Provider>
  );
}

export function usePlatformChrome() {
  const ctx = useContext(PlatformChromeContext);

  if (!ctx) {
    throw new Error(
      "usePlatformChrome must be used inside PlatformChromeProvider"
    );
  }

  return ctx;
}