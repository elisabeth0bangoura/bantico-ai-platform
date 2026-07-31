import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { verifyAndParseState } from "@/lib/auth/googleAuth";

function getFirstDefinedEnv(...names: string[]): string | null {
  for (const name of names) {
    const value = process.env[name];
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }
  return null;
}

function mustAnyEnv(names: string[]): string {
  const value = getFirstDefinedEnv(...names);
  if (!value) {
    throw new Error(`Missing env var: ${names.join(" OR ")}`);
  }
  return value;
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
  const oauthError = url.searchParams.get("error");

  const appUrl = getAppUrl(req);
  const successRedirect = `${appUrl}/signup/connect-calendar?connected=1`;
  const failRedirect = `${appUrl}/signup/connect-calendar?connected=0`;

  try {
    if (oauthError) {
      return NextResponse.redirect(
        `${failRedirect}&error=${encodeURIComponent(oauthError)}`
      );
    }

    if (!code || !state) {
      return NextResponse.redirect(
        `${failRedirect}&error=missing_code_or_state`
      );
    }

    const { uid, flow } = verifyAndParseState(state);

    const clientId = mustAnyEnv([
      "GOOGLE_CLIENT_ID",
      "GOOGLE_OAUTH_CLIENT_ID",
    ]);

    const clientSecret = mustAnyEnv([
      "GOOGLE_CLIENT_SECRET",
      "GOOGLE_OAUTH_CLIENT_SECRET",
    ]);

    const redirectUri = mustAnyEnv([
      "GOOGLE_REDIRECT_URI",
      "GOOGLE_OAUTH_REDIRECT_URI",
    ]);

    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
      }),
    });

    const tokenJson = await tokenRes.json();

    if (!tokenRes.ok) {
      const msg =
        tokenJson?.error_description ||
        tokenJson?.error ||
        "token_exchange_failed";

      return NextResponse.redirect(
        `${failRedirect}&error=${encodeURIComponent(msg)}`
      );
    }

    const db = getAdminDb();

    await db
      .collection("users")
      .doc(uid)
      .collection("integrations")
      .doc("google")
      .set(
        {
          updatedAt: Date.now(),
          [flow]: {
            ...tokenJson,
            obtainedAt: Date.now(),
          },
        },
        { merge: true }
      );

    return NextResponse.redirect(successRedirect);
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : "callback_failed";

    return NextResponse.redirect(
      `${failRedirect}&error=${encodeURIComponent(msg)}`
    );
  }
}