// admin.ts


import "server-only";

import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";

function readEnv(name: string): string | undefined {
  const v = process.env[name];
  if (!v) return undefined;
  const trimmed = v.trim();
  if (!trimmed) return undefined;
  return trimmed;
}

function mustEnv(name: string): string {
  const v = readEnv(name);
  if (!v) throw new Error(`Missing env var: ${name}`);
  return v;
}

function stripOuterQuotes(s: string): string {
  const t = s.trim();

  if (
    (t.startsWith('"') && t.endsWith('"')) ||
    (t.startsWith("'") && t.endsWith("'"))
  ) {
    return t.slice(1, -1);
  }

  return t;
}

function tryLoadServiceAccountFromB64():
  | { projectId: string; clientEmail: string; privateKey: string }
  | null {
  const raw = readEnv("FIREBASE_SERVICE_ACCOUNT_KEY_B64");
  if (!raw) return null;

  try {
    const b64 = stripOuterQuotes(raw);
    const json = Buffer.from(b64, "base64").toString("utf8");
    const sa = JSON.parse(json) as {
      project_id?: string;
      client_email?: string;
      private_key?: string;
      projectId?: string;
      clientEmail?: string;
      privateKey?: string;
    };

    const projectId = sa.project_id || sa.projectId;
    const clientEmail = sa.client_email || sa.clientEmail;
    const privateKeyRaw = sa.private_key || sa.privateKey;

    if (!projectId || !clientEmail || !privateKeyRaw) {
      throw new Error("Decoded service account JSON is missing required fields");
    }

    const privateKey = String(privateKeyRaw).replace(/\\n/g, "\n");

    return {
      projectId: String(projectId),
      clientEmail: String(clientEmail),
      privateKey,
    };
  } catch (error) {
    console.error("[firebase admin] Failed to parse FIREBASE_SERVICE_ACCOUNT_KEY_B64");
    throw error;
  }
}

function loadServiceAccountFromSplitEnv(): {
  projectId: string;
  clientEmail: string;
  privateKey: string;
} {
  const projectId = mustEnv("FIREBASE_PROJECT_ID");
  const clientEmail = mustEnv("FIREBASE_CLIENT_EMAIL");
  const privateKey = mustEnv("FIREBASE_PRIVATE_KEY").replace(/\\n/g, "\n");

  return {
    projectId,
    clientEmail,
    privateKey,
  };
}

function loadServiceAccount() {
  return tryLoadServiceAccountFromB64() || loadServiceAccountFromSplitEnv();
}

export function getAdminApp() {
  if (getApps().length) return getApps()[0];

  const sa = loadServiceAccount();

  return initializeApp({
    credential: cert({
      projectId: sa.projectId,
      clientEmail: sa.clientEmail,
      privateKey: sa.privateKey,
    }),
  });
}

export function getAdminAuth() {
  return getAuth(getAdminApp());
}

export function getAdminDb() {
  return getFirestore(getAdminApp());
}