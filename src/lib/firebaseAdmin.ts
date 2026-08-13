import "server-only";

import {
  applicationDefault,
  cert,
  getApps,
  initializeApp,
  type App,
} from "firebase-admin/app";

import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";

function createAdminApp(): App {
  const existing = getApps()[0];

  if (existing) {
    return existing;
  }

  // Supports BOTH:
  //
  // FIREBASE_ADMIN_PROJECT_ID
  // FIREBASE_ADMIN_CLIENT_EMAIL
  // FIREBASE_ADMIN_PRIVATE_KEY
  //
  // AND your existing:
  //
  // FIREBASE_PROJECT_ID
  // FIREBASE_CLIENT_EMAIL
  // FIREBASE_PRIVATE_KEY

  const projectId =
    process.env.FIREBASE_ADMIN_PROJECT_ID ??
    process.env.FIREBASE_PROJECT_ID ??
    process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;

  const clientEmail =
    process.env.FIREBASE_ADMIN_CLIENT_EMAIL ??
    process.env.FIREBASE_CLIENT_EMAIL;

  const rawPrivateKey =
    process.env.FIREBASE_ADMIN_PRIVATE_KEY ??
    process.env.FIREBASE_PRIVATE_KEY;

  const privateKey =
    rawPrivateKey?.replace(/\\n/g, "\n");

  if (
    projectId &&
    clientEmail &&
    privateKey
  ) {
    return initializeApp({
      credential: cert({
        projectId,
        clientEmail,
        privateKey,
      }),
      projectId,
    });
  }

  return initializeApp({
    credential: applicationDefault(),
    ...(projectId
      ? {
          projectId,
        }
      : {}),
  });
}

export const firebaseAdminApp =
  createAdminApp();

export const adminDb =
  getFirestore(firebaseAdminApp);

export const adminAuth =
  getAuth(firebaseAdminApp);