import { Suspense } from "react";
import ContactClient from "./ContactClient";

export const dynamic = "force-dynamic";

export default function CampaignsPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-[#F7F7F7]">
          <div className="h-6 w-6 animate-spin rounded-full border-2 border-zinc-200 border-t-zinc-500" />
        </div>
      }
    >
      <ContactClient />
    </Suspense>
  );
}