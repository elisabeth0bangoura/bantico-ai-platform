import {
  NextRequest,
  NextResponse,
} from "next/server";

const FUNCTION_URL =
  process.env
    .SEND_TEAM_INVITE_EMAIL_FUNCTION_URL ||
  "https://sendteaminviteemail-d75swaux4a-ey.a.run.app";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
) {
  const authorization =
    request.headers.get(
      "authorization",
    ) || "";

  if (
    !authorization.startsWith(
      "Bearer ",
    )
  ) {
    return NextResponse.json(
      {
        ok: false,
        stage: "proxy_auth",
        error:
          "Missing auth token.",
      },
      {
        status: 401,
      },
    );
  }

  try {
    const body =
      await request.text();

    const upstream =
      await fetch(
        FUNCTION_URL,
        {
          method: "POST",

          headers: {
            "Content-Type":
              "application/json",

            Authorization:
              authorization,
          },

          body,

          cache: "no-store",
        },
      );

    const raw =
      await upstream.text();

    let payload:
      | Record<
          string,
          unknown
        >
      | null = null;

    try {
      payload =
        raw
          ? JSON.parse(raw)
          : null;
    } catch {
      payload = {
        ok: false,
        stage:
          "firebase_non_json_response",
        error:
          raw ||
          `Firebase returned HTTP ${upstream.status}.`,
      };
    }

    if (!upstream.ok) {
      console.error(
        "[api/team/invite] Firebase error",
        {
          status:
            upstream.status,
          statusText:
            upstream.statusText,
          payload,
        },
      );
    }

    return NextResponse.json(
      payload || {
        ok: upstream.ok,
      },
      {
        status:
          upstream.status,
      },
    );
  } catch (error) {
    console.error(
      "[api/team/invite] request failed",
      error,
    );

    return NextResponse.json(
      {
        ok: false,
        stage:
          "proxy_fetch",
        error:
          error instanceof Error
            ? error.message
            : "Could not reach Firebase.",
      },
      {
        status: 502,
      },
    );
  }
}
