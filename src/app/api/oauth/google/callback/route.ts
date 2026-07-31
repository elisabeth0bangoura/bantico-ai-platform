import { NextResponse } from "next/server";
import {
  verifyAndParseState,
  exchangeCodeForTokens,
} from "@/lib/auth/googleAuth";
import { getAdminDb } from "@/lib/firebase/admin";

function getFirstDefinedEnv(...names: string[]): string | null {
  for (const name of names) {
    const value = process.env[name];
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }
  return null;
}

function getAppUrl(req: Request): string {
  const fromEnv = getFirstDefinedEnv(
    "APP_URL",
    "NEXT_PUBLIC_APP_URL",
    "NEXT_PUBLIC_SITE_URL"
  );

  if (fromEnv) return fromEnv.replace(/\/$/, "");

  const origin = req.headers.get("origin");
  if (origin) return origin.replace(/\/$/, "");

  return "http://localhost:3000";
}

export async function GET(req: Request) {
  const url = new URL(req.url);

  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const error = url.searchParams.get("error");

  const appUrl = getAppUrl(req);
  const successRedirect = new URL("/SideBar", appUrl);

  if (error) {
    const fail = new URL("/SideBar", appUrl);
    fail.searchParams.set("oauth", "failed");
    fail.searchParams.set("reason", error);
    return NextResponse.redirect(fail.toString());
  }

  if (!code || !state) {
    const fail = new URL("/SideBar", appUrl);
    fail.searchParams.set("oauth", "failed");
    fail.searchParams.set("reason", "missing_code_or_state");
    return NextResponse.redirect(fail.toString());
  }

  try {
    const { uid, flow } = verifyAndParseState(state);

    const tokens = await exchangeCodeForTokens(code);

    const db = getAdminDb();
    await db.collection("google_oauth").doc(uid).set(
      {
        uid,
        flow,
        updatedAt: Date.now(),
        access_token: tokens.access_token,
        refresh_token: tokens.refresh_token ?? null,
        expires_in: tokens.expires_in,
        scope: tokens.scope,
        token_type: tokens.token_type,
      },
      { merge: true }
    );

    successRedirect.searchParams.set("oauth", "success");
    successRedirect.searchParams.set("flow", flow);

    return NextResponse.redirect(successRedirect.toString());
  } catch (e: unknown) {
    const fail = new URL("/SideBar", appUrl);
    fail.searchParams.set("oauth", "failed");
    fail.searchParams.set(
      "reason",
      e instanceof Error ? e.message : "callback_error"
    );
    return NextResponse.redirect(fail.toString());
  }
}