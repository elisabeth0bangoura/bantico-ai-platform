"use client";

import * as React from "react";
import { Toaster } from "sonner";

export function AnimatedUIToasterProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <>
      {children}
      <Toaster richColors position="top-right" />
    </>
  );
}
