// app/r/[shortId]/route.ts

import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const REDIRECT_FUNCTION_BASE =
  "https://redirectshortlink-snzoakuexq-ey.a.run.app";

type RouteContext = {
  params: Promise<{ shortId: string }> | { shortId: string };
};

async function getParams(context: RouteContext) {
  return Promise.resolve(context.params);
}

function copyForwardedHeaders(request: NextRequest) {
  const headers = new Headers();

  const userAgent = request.headers.get("user-agent");
  const forwardedFor = request.headers.get("x-forwarded-for");
  const realIp = request.headers.get("x-real-ip");
  const referer = request.headers.get("referer");
  const acceptLanguage = request.headers.get("accept-language");

  if (userAgent) headers.set("user-agent", userAgent);
  if (forwardedFor) headers.set("x-forwarded-for", forwardedFor);
  if (realIp) headers.set("x-real-ip", realIp);
  if (referer) headers.set("referer", referer);
  if (acceptLanguage) headers.set("accept-language", acceptLanguage);

  return headers;
}

async function handleRedirect(request: NextRequest, context: RouteContext) {
  const params = await getParams(context);
  const shortId = params.shortId?.trim();

  if (!shortId) {
    return new NextResponse("Missing short link id", { status: 400 });
  }

  const target = new URL(
    `/r/${encodeURIComponent(shortId)}`,
    REDIRECT_FUNCTION_BASE
  );

  target.search = request.nextUrl.search;

  const cfResponse = await fetch(target.toString(), {
    method: "GET",
    redirect: "manual",
    cache: "no-store",
    headers: copyForwardedHeaders(request),
  });

  const location = cfResponse.headers.get("location");

  if (location) {
    return NextResponse.redirect(location, 302);
  }

  const body = await cfResponse.text();

  return new NextResponse(body || "Redirect failed", {
    status: cfResponse.status,
    headers: {
      "content-type":
        cfResponse.headers.get("content-type") || "text/plain; charset=utf-8",
    },
  });
}

export async function GET(request: NextRequest, context: RouteContext) {
  return handleRedirect(request, context);
}

export async function HEAD(request: NextRequest, context: RouteContext) {
  const response = await handleRedirect(request, context);

  return new NextResponse(null, {
    status: response.status,
    headers: response.headers,
  });
}