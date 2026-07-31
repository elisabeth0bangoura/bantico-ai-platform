// src/app/api/oauth/google/url/route.ts

import { NextResponse } from "next/server";
import { getAdminAuth } from "@/lib/firebase/admin";
import { buildGoogleAuthUrl } from "@/lib/auth/googleAuth";

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const flow =
      url.searchParams.get("flow") === "gmail" ? "gmail" : "calendar";

    const authHeader = req.headers.get("authorization") || "";
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    const idToken = match?.[1];

    if (!idToken) {
      return NextResponse.json(
        { error: "Missing Bearer token" },
        { status: 401 }
      );
    }

    const decoded = await getAdminAuth().verifyIdToken(idToken, true);
    const consentUrl = buildGoogleAuthUrl(decoded.uid, flow);

    return NextResponse.json({ url: consentUrl });
  } catch (e: unknown) {
    console.error("google url route failed:", e);

    return NextResponse.json(
      {
        error: e instanceof Error ? e.message : "google_url_failed",
      },
      { status: 500 }
    );
  }
}