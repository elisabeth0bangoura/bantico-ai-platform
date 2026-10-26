// One-file Unipile test. Run: npm install express && node server.js
// Node.js 18+ is required (built-in fetch).
const express = require("express");
const app = express();

// Copy the EXACT DSN from Unipile Dashboard (example: https://api1.unipile.com:13111).

const UNIPILE_DSN = "https://api59.unipile.com:18900";
const UNIPILE_API_KEY = "sP6YeOSB.l5V6XHjt9ZXKOe8Lb7nRnW/icG8NWMe2LNjMoDSMAF8=";
const LINKEDIN_ACCOUNT_ID = "rV7tFpZWTb2Vo87LNNQEkw";

"use strict";

/**
 * Isolated Unipile LinkedIn Classic search test for Soo.
 * Read-only: it searches people and prints results. No Firebase writes,
 * no connection requests, no outreach, no changes to Bantico.
 *
 * Node.js 18+ required (built-in fetch). No npm install needed.
 * Run: UNIPILE_API_KEY="your-key" node server.js
 * Optional: SHOW_RAW=1 UNIPILE_API_KEY="your-key" node server.js
 */

const LIMIT = 30;

const BASE = {
  api: "classic",
  category: "people",
  location: ["103644278"],
};

// Run these searches separately to identify overly restrictive filters.
// 1339: Food and Beverage Retail
// 1359: Retail Health and Personal Care Products
// 1231: Wholesale Food and Beverage
const TESTS = [
  {
    label: "1. Original: food retail + owner + company health food",
    filters: {
      ...BASE,
      industry: ["1339"],
      advanced_keywords: { title: "Owner", company: "health food" },
    },
  },
  {
    label: "2. Remove company keyword (keep Owner)",
    filters: {
      ...BASE,
      industry: ["1339"],
      advanced_keywords: { title: "Owner" },
    },
  },
  {
    label: "3. Remove both title and company keywords",
    filters: { ...BASE, industry: ["1339"] },
  },
  {
    label: "4. Health & personal care retail + Owner",
    filters: {
      ...BASE,
      industry: ["1359"],
      advanced_keywords: { title: "Owner" },
    },
  },
  {
    label: "5. Wholesale food & beverage + Owner",
    filters: {
      ...BASE,
      industry: ["1231"],
      advanced_keywords: { title: "Owner" },
    },
  },
  {
    label: "6. All 3 industries + Owner (without company keyword)",
    filters: {
      ...BASE,
      industry: ["1339", "1359", "1231"],
      advanced_keywords: { title: "Owner" },
    },
  },
];

function isRealName(value) {
  const name = typeof value === "string" ? value.trim() : "";
  if (!name || name.length < 3 || !/[\p{L}]{2,}/u.test(name)) return false;
  return !/^(?:linkedin\s*(?:member|mitglied|membre|user|profile)|private\s*(?:member|profile)|unknown(?:\s+(?:user|member|person))?|anonymous(?:\s+(?:user|member))?|member|n\/?a|not available|profile unavailable|restricted profile)(?:\b|\s*[·|([{:–—-])/i.test(name);
}

function getItems(result) {
  if (Array.isArray(result?.items)) return result.items;
  if (Array.isArray(result?.data?.items)) return result.data.items;
  return [];
}

async function searchOne(test, index) {
  const url = new URL(`${UNIPILE_DSN.replace(/\/$/, "")}/api/v1/linkedin/search`);
  url.searchParams.set("account_id", LINKEDIN_ACCOUNT_ID);
  url.searchParams.set("limit", String(LIMIT));

  console.log(`\n${"=".repeat(76)}\n${test.label}`);
  console.log("Filters:", JSON.stringify(test.filters, null, 2));

  let response;
  let result;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        "X-API-KEY": UNIPILE_API_KEY,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(test.filters),
      signal: AbortSignal.timeout(30000),
    });
    const body = await response.text();
    try { result = JSON.parse(body); } catch { result = { raw: body }; }
  } catch (error) {
    console.error("Request error:", error.message);
    return { test: index + 1, http: "ERROR", returned: 0, realNames: 0, hiddenNames: 0, outOfNetwork: 0, cursor: "?", error: error.message };
  }

  console.log(`HTTP ${response.status}`);
  if (process.env.SHOW_RAW === "1") {
    // Original exact Unipile response. To avoid large terminal logs this is opt-in.
    console.log("RAW response:", JSON.stringify(result, null, 2));
  }
  const items = getItems(result);
  const realNames = items.filter((item) => isRealName(item.name));
  const hiddenNames = items.length - realNames.length;
  const outOfNetwork = items.filter((item) => String(item.network_distance || "").toUpperCase() === "OUT_OF_NETWORK").length;
  const cursor = result?.cursor ?? result?.paging?.cursor ?? null;
  console.log(`Returned: ${items.length} | Real names: ${realNames.length} | Hidden/unknown names: ${hiddenNames} | OUT_OF_NETWORK: ${outOfNetwork}`);
  console.log(`Next cursor: ${cursor === null ? "none" : String(cursor)}`);
  if (!response.ok) {
    console.error("Unipile error:", JSON.stringify(result, null, 2).slice(0, 2400));
  } else {
    // Show a small sample of returned records; do not confuse HTTP 200 with usable leads.
    console.table(items.slice(0, 10).map((item) => ({
      name: item.name || "(missing)",
      realName: isRealName(item.name),
      headline: String(item.headline || "").slice(0, 55),
      network: item.network_distance || "",
      id: item.id || "",
    })));
  }
  return {
    test: index + 1,
    http: response.status,
    returned: items.length,
    realNames: realNames.length,
    hiddenNames,
    outOfNetwork,
    cursor: cursor === null ? "none" : "yes",
  };
}

async function main() {
  if (!/^https:\/\/[^\s/]+\/?$/.test(UNIPILE_DSN)) {
    throw new Error("UNIPILE_DSN must be a full HTTPS hostname and port from Unipile.");
  }
  if (!UNIPILE_API_KEY || !LINKEDIN_ACCOUNT_ID) {
    throw new Error("Set UNIPILE_API_KEY (and, if needed, LINKEDIN_ACCOUNT_ID) before running.");
  }
  const summary = [];
  for (let i = 0; i < TESTS.length; i++) {
    summary.push(await searchOne(TESTS[i], i));
    if (i < TESTS.length - 1) await new Promise((resolve) => setTimeout(resolve, 350));
  }
  console.log(`\n${"=".repeat(76)}\nCOMPARISON SUMMARY`);
  console.table(summary);
  console.log("Note: returned names reflect visibility for this Unipile account. HTTP 200 does not guarantee usable outreach leads.");
  if (summary.some((row) => row.http !== 200)) process.exitCode = 1;
}

main().catch((error) => { console.error("Test failed:", error.message); process.exitCode = 1; });
