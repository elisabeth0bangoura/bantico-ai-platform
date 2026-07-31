// useTriggerStripeSync.ts

import { useCallback, useRef, useState } from "react";
import { getAuth } from "firebase/auth";

const SYNC_URL = `${process.env.NEXT_PUBLIC_FIREBASE_FUNCTIONS_URL}/syncStripeHttp`;

export function useTriggerStripeSync() {
  const [syncing, setSyncing] = useState(false);
  const inFlight = useRef(false);

  const triggerSync = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setSyncing(true);

    try {
      const token = await getAuth().currentUser?.getIdToken();
      if (!token) throw new Error("Not authenticated");

      const res = await fetch(SYNC_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
      });

      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || "Sync failed");
      }
    } catch (err) {
      console.error("[triggerStripeSync]", err);
    } finally {
      setSyncing(false);
      inFlight.current = false;
    }
  }, []);

  return { triggerSync, syncing };
}