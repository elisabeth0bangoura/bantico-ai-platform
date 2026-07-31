// src/lib/OpenGlobe.ts
"use client";

export function OpenGlobe(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event("globe:open"));
}

export function CloseGlobe(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event("globe:exit"));
}

export default OpenGlobe;