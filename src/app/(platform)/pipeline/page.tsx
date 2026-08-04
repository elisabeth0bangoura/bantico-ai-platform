"use client";

import { useSearchParams } from "next/navigation";
import CreateOutreachListPage from "./CreateOutreachListPage";
import DetailPage from "./DetailPage";

export default function OutreachPage() {
  const searchParams = useSearchParams();

  const isCreate =
    searchParams.get("mode") === "create" ||
    searchParams.get("createOutreachList") === "1";

  return (
    <>
      <DetailPage />
      {isCreate ? <CreateOutreachListPage /> : null}
    </>
  );
}