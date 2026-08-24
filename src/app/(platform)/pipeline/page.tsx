"use client";

import { useEffect, useState } from "react";

import CreateOutreachListPage from "./CreateOutreachListPage";
import DetailPage from "./DetailPage";

export default function OutreachPage() {
  const [isCreate, setIsCreate] = useState(false);

  useEffect(() => {
    const syncCreateMode = () => {
      const searchParams = new URLSearchParams(window.location.search);

      setIsCreate(
        searchParams.get("mode") === "create" ||
          searchParams.get("createOutreachList") === "1",
      );
    };

    syncCreateMode();
    window.addEventListener("popstate", syncCreateMode);

    return () => {
      window.removeEventListener("popstate", syncCreateMode);
    };
  }, []);

  useEffect(() => {
    const searchParams = new URLSearchParams(window.location.search);

    const nextIsCreate =
      searchParams.get("mode") === "create" ||
      searchParams.get("createOutreachList") === "1";

    setIsCreate((current) =>
      current === nextIsCreate ? current : nextIsCreate,
    );
  });

  return (
    <div className="relative h-full min-h-0 w-full min-w-0 overflow-hidden">
      <DetailPage />
      {isCreate ? <CreateOutreachListPage /> : null}
    </div>
  );
}
