import { Suspense } from "react";
import PlatformLayoutClient from "./PlatformLayoutClient";

export default function PlatformLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <Suspense fallback={null}>
      <PlatformLayoutClient>{children}</PlatformLayoutClient>
    </Suspense>
  );
}