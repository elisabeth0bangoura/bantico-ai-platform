"use client";

import {
  GoogleAuthProvider,
  linkWithPopup,
  reauthenticateWithPopup,
  type User,
} from "firebase/auth";
import {
  collection,
  doc,
  getDocs,
  serverTimestamp,
  setDoc,
  writeBatch,
} from "firebase/firestore";
import { auth, db } from "@/lib/firebaseClient";

type SearchConsoleSiteEntry = {
  siteUrl: string;
  permissionLevel: string;
};

type SearchConsoleSitesResponse = {
  siteEntry?: SearchConsoleSiteEntry[];
};

type SearchAnalyticsApiRow = {
  keys?: string[];
  clicks?: number;
  impressions?: number;
  ctr?: number;
  position?: number;
};

type SearchAnalyticsResponse = {
  rows?: SearchAnalyticsApiRow[];
};

export type SyncedSearchConsoleRow = {
  query: string;
  page: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
};

function formatDateUTC(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function getLast28DaysRange() {
  const end = new Date();
  end.setUTCDate(end.getUTCDate() - 1);
  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - 27);

  return {
    startDate: formatDateUTC(start),
    endDate: formatDateUTC(end),
  };
}

function integrationDocRef(uid: string) {
  return doc(db, "businesses", uid, "integrations", "googleSearchConsole");
}

function rowsCollectionRef(uid: string) {
  return collection(
    db,
    "businesses",
    uid,
    "integrations",
    "googleSearchConsole",
    "rows"
  );
}

async function markDebug(
  uid: string,
  data: Record<string, unknown>
): Promise<void> {
  await setDoc(
    integrationDocRef(uid),
    {
      provider: "google_search_console",
      updatedAt: serverTimestamp(),
      debug: {
        ...data,
        updatedAt: serverTimestamp(),
      },
    },
    { merge: true }
  );
}

async function getSearchConsoleAccessToken(user: User): Promise<string> {
  const provider = new GoogleAuthProvider();
  provider.addScope("https://www.googleapis.com/auth/webmasters.readonly");
  provider.setCustomParameters({ prompt: "consent" });

  const alreadyLinked = user.providerData.some(
    (p) => p.providerId === "google.com"
  );

  const result = alreadyLinked
    ? await reauthenticateWithPopup(user, provider)
    : await linkWithPopup(user, provider);

  const credential = GoogleAuthProvider.credentialFromResult(result);
  const accessToken = credential?.accessToken;

  if (!accessToken) {
    throw new Error("Google access token was not returned.");
  }

  return accessToken;
}

async function fetchSearchConsoleSites(
  accessToken: string
): Promise<SearchConsoleSiteEntry[]> {
  const res = await fetch("https://www.googleapis.com/webmasters/v3/sites", {
    method: "GET",
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`sites.list failed (${res.status}): ${text}`);
  }

  const data = (await res.json()) as SearchConsoleSitesResponse;
  return data.siteEntry ?? [];
}

async function fetchSearchAnalyticsRows(
  accessToken: string,
  siteUrl: string,
  startDate: string,
  endDate: string
): Promise<SyncedSearchConsoleRow[]> {
  const encodedSiteUrl = encodeURIComponent(siteUrl);

  const res = await fetch(
    `https://www.googleapis.com/webmasters/v3/sites/${encodedSiteUrl}/searchAnalytics/query`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        startDate,
        endDate,
        dimensions: ["query", "page"],
        rowLimit: 200,
      }),
    }
  );

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`searchAnalytics.query failed (${res.status}): ${text}`);
  }

  const data = (await res.json()) as SearchAnalyticsResponse;

  return (data.rows ?? []).map((row) => ({
    query: row.keys?.[0] ?? "",
    page: row.keys?.[1] ?? "",
    clicks: Number(row.clicks ?? 0),
    impressions: Number(row.impressions ?? 0),
    ctr: Number(row.ctr ?? 0),
    position: Number(row.position ?? 0),
  }));
}

function pickDefaultSite(
  sites: SearchConsoleSiteEntry[]
): SearchConsoleSiteEntry | null {
  if (!sites.length) return null;

  const domainProperty = sites.find((s) => s.siteUrl.startsWith("sc-domain:"));
  return domainProperty ?? sites[0];
}

async function clearOldRows(uid: string) {
  const snapshot = await getDocs(rowsCollectionRef(uid));
  if (snapshot.empty) return;

  for (let i = 0; i < snapshot.docs.length; i += 400) {
    const batch = writeBatch(db);
    snapshot.docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
    await batch.commit();
  }
}

async function saveSearchConsoleSync(params: {
  uid: string;
  selectedSite: SearchConsoleSiteEntry;
  allSites: SearchConsoleSiteEntry[];
  rows: SyncedSearchConsoleRow[];
  startDate: string;
  endDate: string;
}) {
  const { uid, selectedSite, allSites, rows, startDate, endDate } = params;

  await setDoc(
    integrationDocRef(uid),
    {
      connected: true,
      status: "connected",
      provider: "google_search_console",
      selectedSiteUrl: selectedSite.siteUrl,
      selectedPermissionLevel: selectedSite.permissionLevel,
      availableSites: allSites,
      startDate,
      endDate,
      rowCount: rows.length,
      connectedAt: serverTimestamp(),
      lastSyncedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      debug: {
        step: "save_complete",
        rowCount: rows.length,
        selectedSiteUrl: selectedSite.siteUrl,
        updatedAt: serverTimestamp(),
      },
    },
    { merge: true }
  );

  await clearOldRows(uid);

  for (let i = 0; i < rows.length; i += 400) {
    const chunk = rows.slice(i, i + 400);
    const batch = writeBatch(db);

    chunk.forEach((row, index) => {
      const absoluteIndex = i + index;
      const rowRef = doc(rowsCollectionRef(uid), String(absoluteIndex + 1));

      batch.set(rowRef, {
        ...row,
        syncedAt: serverTimestamp(),
        sortIndex: absoluteIndex + 1,
      });
    });

    await batch.commit();
  }
}

export async function connectAndSyncSearchConsole() {
  const user = auth.currentUser;

  if (!user) {
    throw new Error("No authenticated user found.");
  }

  try {
    await markDebug(user.uid, {
      step: "start",
      email: user.email ?? null,
    });

    const accessToken = await getSearchConsoleAccessToken(user);

    await markDebug(user.uid, {
      step: "got_access_token",
    });

    const sites = await fetchSearchConsoleSites(accessToken);

    await markDebug(user.uid, {
      step: "sites_fetched",
      siteCount: sites.length,
      siteUrls: sites.map((s) => s.siteUrl),
    });

    if (!sites.length) {
      throw new Error(
        "No Search Console properties found for this Google account."
      );
    }

    const selectedSite = pickDefaultSite(sites);

    if (!selectedSite) {
      throw new Error("Could not select a Search Console property.");
    }

    const { startDate, endDate } = getLast28DaysRange();

    const rows = await fetchSearchAnalyticsRows(
      accessToken,
      selectedSite.siteUrl,
      startDate,
      endDate
    );

    await markDebug(user.uid, {
      step: "rows_fetched",
      selectedSiteUrl: selectedSite.siteUrl,
      rowCount: rows.length,
      startDate,
      endDate,
    });

    await saveSearchConsoleSync({
      uid: user.uid,
      selectedSite,
      allSites: sites,
      rows,
      startDate,
      endDate,
    });

    return {
      selectedSite,
      sites,
      rows,
      startDate,
      endDate,
    };
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Unknown Search Console error";

    try {
      await setDoc(
        integrationDocRef(user.uid),
        {
          connected: false,
          status: "error",
          provider: "google_search_console",
          updatedAt: serverTimestamp(),
          debug: {
            step: "error",
            errorMessage: message,
            updatedAt: serverTimestamp(),
          },
        },
        { merge: true }
      );
    } catch (writeError) {
      console.error("Failed to write debug error doc:", writeError);
    }

    throw error;
  }
}