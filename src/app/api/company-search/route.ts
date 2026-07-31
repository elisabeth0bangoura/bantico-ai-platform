import { NextResponse } from "next/server";

type BrandfetchSearchResult = {
  icon?: string | null;
  name?: string | null;
  domain?: string | null;
  claimed?: boolean;
  brandId?: string | null;
};

function cleanText(value: unknown) {
  return String(value ?? "").trim();
}

function normalizeDomain(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .split("/")[0];
}

function googleFaviconUrl(domain: string) {
  return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(
    domain,
  )}&sz=64`;
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const q = cleanText(searchParams.get("q"));

  if (q.length < 2) {
    return NextResponse.json({ results: [] });
  }

  const clientId =
    process.env.BRANDFETCH_CLIENT_ID ||
    process.env.NEXT_PUBLIC_BRANDFETCH_CLIENT_ID ||
    "";

  if (!clientId) {
    return NextResponse.json(
      {
        results: [],
        error: "Missing BRANDFETCH_CLIENT_ID",
      },
      { status: 200 },
    );
  }

  try {
    const response = await fetch(
      `https://api.brandfetch.io/v2/search/${encodeURIComponent(
        q,
      )}?c=${encodeURIComponent(clientId)}`,
      {
        method: "GET",
        headers: {
          Accept: "application/json",
        },
        next: {
          revalidate: 60 * 60 * 24,
        },
      },
    );

    if (!response.ok) {
      return NextResponse.json(
        {
          results: [],
          error: `Brandfetch failed with ${response.status}`,
        },
        { status: 200 },
      );
    }

    const json = (await response.json()) as BrandfetchSearchResult[];

    const results = Array.isArray(json)
      ? json
          .map((item) => {
            const domain = normalizeDomain(cleanText(item.domain));
            const name = cleanText(item.name) || domain;

            if (!name || !domain) return null;

            return {
              id: cleanText(item.brandId) || domain,
              name,
              domain,
              logoUrl: cleanText(item.icon) || googleFaviconUrl(domain),
              icon: cleanText(item.icon),
              claimed: Boolean(item.claimed),
              source: "brandfetch" as const,
            };
          })
          .filter(Boolean)
          .slice(0, 10)
      : [];

    return NextResponse.json({ results });
  } catch (error) {
    console.error("Company search failed:", error);

    return NextResponse.json(
      {
        results: [],
        error: "Company search failed",
      },
      { status: 200 },
    );
  }
}