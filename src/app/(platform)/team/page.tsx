import { Suspense } from "react";
import TeamClient from "./TeamClient";

export default function TeamPage() {
  return (
    <Suspense fallback={null}>
      <TeamClient />
    </Suspense>
  );
}