import "server-only";
import { redirect } from "next/navigation";
import { Timestamp } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebaseAdmin";

function toMillis(value: unknown): number | null {
  if (value instanceof Timestamp) return value.toMillis();
  if (
    value &&
    typeof value === "object" &&
    "toMillis" in value &&
    typeof (value as { toMillis?: unknown }).toMillis === "function"
  ) {
    return (value as { toMillis: () => number }).toMillis();
  }
  return null;
}

export async function workspaceHasPaidAccess(workspaceId: string) {
  const snap = await adminDb.collection("workspaces").doc(workspaceId).get();
  if (!snap.exists) return false;

  const billing = snap.data()?.billing;
  if (!billing?.accessAllowed) return false;

  const accessUntil = toMillis(billing.accessUntil);
  return accessUntil !== null && accessUntil > Date.now();
}

export async function requirePaidWorkspace(workspaceId: string) {
  if (!(await workspaceHasPaidAccess(workspaceId))) {
    redirect("/signup/paywall");
  }
}
