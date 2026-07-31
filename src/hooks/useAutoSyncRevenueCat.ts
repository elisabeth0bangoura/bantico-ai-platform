// Hooks/ useAutoSyncRevenueCat.ts

import { useEffect } from "react";
import { getAuth, onAuthStateChanged } from "firebase/auth";
import { getFirestore, doc, getDoc } from "firebase/firestore";
import { app } from "@/lib/firebaseClient";

export function useAutoSyncRevenueCat() {
  useEffect(() => {
    const auth = getAuth(app);

    const unsub = onAuthStateChanged(auth, async (user) => {
      if (!user) return;

      const db = getFirestore(app);

      const integrationSnap = await getDoc(
        doc(db, "businesses", user.uid, "integrations", "revenuecat")
      );
      if (!integrationSnap.exists() || integrationSnap.data()?.status !== "connected") {
        console.log("[useAutoSyncRevenueCat] not connected, skipping");
        return;
      }

      console.log("[useAutoSyncRevenueCat] triggering sync...");
      const token = await user.getIdToken();
      const res = await fetch("https://syncrevenuecathttp-snzoakuexq-ey.a.run.app", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });

      const data = await res.json();
      console.log("[useAutoSyncRevenueCat] result:", data);
    });

    return () => unsub();
  }, []);
}