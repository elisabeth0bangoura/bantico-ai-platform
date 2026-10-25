// One-file Unipile test. Run: npm install express && node server.js
// Node.js 18+ is required (built-in fetch).
const express = require("express");
const app = express();

// Copy the EXACT DSN from Unipile Dashboard (example: https://api1.unipile.com:13111).

const UNIPILE_DSN = "https://api59.unipile.com:18900";
const UNIPILE_API_KEY = "sP6YeOSB.l5V6XHjt9ZXKOe8Lb7nRnW/icG8NWMe2LNjMoDSMAF8=";
const LINKEDIN_ACCOUNT_ID = "rV7tFpZWTb2Vo87LNNQEkw";


// Change ONLY this object to test different LinkedIn Classic filters.
// 1339 = Food and Beverage Retail; 1359 = Retail Health and Personal Care Products;
// 1231 = Wholesale Food and Beverage. These are the IDs from Soo's saved agent.
const filters = {
  api: "classic",
  category: "people",
  industry: ["1339"],
  location: ["103644278"],
  advanced_keywords: {
    title: "Owner",
    company: "health food"
  }
};

async function testSearch() {
  if (!/^https:\/\/[^\s/]+(?:\/)?$/.test(UNIPILE_DSN) || UNIPILE_DSN.includes("PASTE_")) {
    throw new Error("Set UNIPILE_DSN to the actual DSN from your Unipile dashboard, including its port if shown.");
  }
  if (UNIPILE_API_KEY.startsWith("PASTE_") || LINKEDIN_ACCOUNT_ID.startsWith("PASTE_")) {
    throw new Error("Set UNIPILE_API_KEY and LINKEDIN_ACCOUNT_ID at the top of server.js.");
  }

  const url = new URL(`${UNIPILE_DSN.replace(/\/$/, "")}/api/v1/linkedin/search`);
  url.searchParams.set("account_id", LINKEDIN_ACCOUNT_ID);
  url.searchParams.set("limit", "10");

  console.log("\nUnipile request filters:\n", JSON.stringify(filters, null, 2));
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "X-API-KEY": UNIPILE_API_KEY,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(filters),
  });

  const raw = await response.text();
  let result;
  try { result = JSON.parse(raw); } catch { result = raw; }
  console.log(`\nUnipile HTTP ${response.status}:`);
  console.log(JSON.stringify(result, null, 2)); // EXACT API response; no Bantico filtering
  if (!response.ok) process.exitCode = 1;
}

// Starting server.js immediately runs ONE search and prints it in the terminal.
// No browser, routes, or extra files needed.
const server = app.listen(3005, async () => {
  try { await testSearch(); }
  catch (error) { console.error("Search failed:", error.message); process.exitCode = 1; }
  finally { server.close(); }
});
