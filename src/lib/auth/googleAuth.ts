// src/lib/auth/googleAuth.ts
import crypto from "crypto";

export type GoogleFlow = "calendar" | "gmail";

function mustEnv(name: string) {
  const v = process.env[name];
  if (!v) throw new Error(`Missing env var: ${name}`);
  return v;
}

/**
 * Signs the base64url-encoded JSON payload (bodyB64) with HMAC-SHA256.
 * Output is base64url so it’s safe in query params.
 */
function signStateBody(bodyB64: string) {
  return crypto
    .createHmac("sha256", mustEnv("OAUTH_STATE_SECRET"))
    .update(bodyB64)
    .digest("base64url");
}

/**
 * Timing-safe compare for signatures.
 */
function safeEqual(a: string, b: string) {
  const aa = Buffer.from(a);
  const bb = Buffer.from(b);
  if (aa.length !== bb.length) return false;
  return crypto.timingSafeEqual(aa, bb);
}

export function buildGoogleAuthUrl(uid: string, flow: GoogleFlow) {
  const clientId = mustEnv("GOOGLE_CLIENT_ID");
  const redirectUri = mustEnv("GOOGLE_REDIRECT_URI"); // MUST match Google Console redirect URI exactly

  const scopes =
    flow === "calendar"
      ? [
          "openid",
          "email",
          "profile",

          // ✅ READ (for checking availability / reading)
          "https://www.googleapis.com/auth/calendar.readonly",

          // ✅ WRITE (for creating/deleting booking events)
          // This is the key you were missing.
          "https://www.googleapis.com/auth/calendar.events",
        ]
      : [
          "openid",
          "email",
          "profile",
          "https://www.googleapis.com/auth/gmail.readonly",
        ];

  const payload = JSON.stringify({
    uid,
    flow,
    ts: Date.now(),
    nonce: crypto.randomBytes(16).toString("hex"),
  });

  const bodyB64 = Buffer.from(payload, "utf8").toString("base64url");
  const sig = signStateBody(bodyB64);
  const state = `${bodyB64}.${sig}`;

  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("response_type", "code");

  // ✅ refresh token support (needed for server-side calendar writes later)
  url.searchParams.set("access_type", "offline");

  // ✅ IMPORTANT: forces Google to show consent again when you add new scopes
  // Without this, you may never get the new write permissions.
  url.searchParams.set("prompt", "consent");

  // ✅ nice behavior if you add more scopes later
  url.searchParams.set("include_granted_scopes", "true");

  url.searchParams.set("scope", scopes.join(" "));
  url.searchParams.set("state", state);

  return url.toString();
}

/**
 * Verifies state signature and parses payload.
 * Also enforces an expiry window (default 10 minutes).
 */
export function verifyAndParseState(
  state: string,
  opts?: { maxAgeMs?: number }
): { uid: string; flow: GoogleFlow } {
  const maxAgeMs = opts?.maxAgeMs ?? 10 * 60 * 1000;

  const [bodyB64, sig] = String(state || "").split(".");
  if (!bodyB64 || !sig) throw new Error("Invalid state");

  const expected = signStateBody(bodyB64);
  if (!safeEqual(sig, expected)) throw new Error("Bad state signature");

  const payloadStr = Buffer.from(bodyB64, "base64url").toString("utf8");
  const parsed = JSON.parse(payloadStr) as any;

  if (!parsed?.uid) throw new Error("State missing uid");

  const flow: GoogleFlow = parsed.flow === "gmail" ? "gmail" : "calendar";

  if (typeof parsed.ts === "number") {
    const age = Date.now() - parsed.ts;
    if (age < 0 || age > maxAgeMs) throw new Error("State expired");
  }

  return { uid: String(parsed.uid), flow };
}

export async function exchangeCodeForTokens(code: string) {
  const body = new URLSearchParams();
  body.set("code", code);
  body.set("client_id", mustEnv("GOOGLE_CLIENT_ID"));
  body.set("client_secret", mustEnv("GOOGLE_CLIENT_SECRET"));
  body.set("redirect_uri", mustEnv("GOOGLE_REDIRECT_URI"));
  body.set("grant_type", "authorization_code");

  const resp = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });

  const data = await resp.json();
  if (!resp.ok) {
    throw new Error(
      data?.error_description || data?.error || "Token exchange failed"
    );
  }

  return data as {
    access_token: string;
    expires_in: number;
    refresh_token?: string;
    scope: string;
    token_type: string;
    id_token?: string;
  };
}
