// useAutoSyncStripe.ts

import { useEffect, useRef } from "react";
import { doc, getDoc } from "firebase/firestore";
import { getAuth, onAuthStateChanged } from "firebase/auth";
import { db } from "@/lib/firebaseClient";
import { useTriggerStripeSync } from "./useTriggerStripeSync";

export function useAutoSyncStripe() {
  const { triggerSync } = useTriggerStripeSync();
  const didRun = useRef(false);

  useEffect(() => {
    const unsub = onAuthStateChanged(getAuth(), async (user) => {
      if (!user || didRun.current) return;
      didRun.current = true;

      const uid = user.uid;

      const integrationSnap = await getDoc(
        doc(db, "businesses", uid, "integrations", "stripe")
      );
      if (!integrationSnap.exists()) return;
      if (integrationSnap.data()?.status !== "connected") return;

      const metricsSnap = await getDoc(
        doc(db, "businesses", uid, "metrics", "stripe")
      );
      if (metricsSnap.exists()) return; // already synced

      console.log("[useAutoSyncStripe] triggering first sync...");
      await triggerSync();
    });

    return () => unsub();
  }, [triggerSync]);
}