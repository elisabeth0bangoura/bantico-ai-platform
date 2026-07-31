/**
 * Bantico Tracking Script v2
 * Sticky journey version — works like Visitors-style first-party tracking.
 *
 * Paste before </body> on your site:
 *
 * <script
 *   src="https://app.bantico.com/bantico.js"
 *   data-token="your-project-token"
 *   data-owner-uid="optional-owner-uid"
 *   data-project-id="optional-project-id"
 *   defer
 * ></script>
 *
 * Required tracking-link behavior:
 * For short script-only links, generate:
 *   https://customerwebsite.com/page?b=<shortId>
 * The script sends that shortId to ingestEvent, and the backend resolves:
 *   shortLinks/<shortId>
 *
 * Legacy behavior still works:
 *   ?bnt_journey=<base64url-json>
 * or direct params like:
 *   ?bnt_campaign_id=...&bnt_target_id=...&bnt_link_id=...&bnt_owner_uid=...&bnt_project_id=...
 *
 * This script then saves that identity as a FIRST-PARTY cookie/localStorage value
 * on the customer website domain and keeps using it on later pages.
 */
(function () {
  "use strict";

  var BUILD = "website-plus-campaign-tracking-v15-shortlink-without-token";

  var memoryStorage = {};
  var memoryVisitorId = "";
  var memorySession = null;
  var memoryCampaignIdentity = null;

  var lastTrackedUrl = null;
  var lastObservedUrl = "";
  var currentPageInstanceId = "";
  var currentExitEventId = "";
  var currentExitAttemptCount = 0;
  var isCleaningTrackingUrl = false;

  var WINDOW_NAME_MARKER = "__BANTICO_WINDOW_STORE__:";

  var VISITOR_KEY = "bantico_vid";
  var SESSION_KEY = "bantico_sid";
  var CAMPAIGN_IDENTITY_KEY = "bantico_cid";

  var CAMPAIGN_IDENTITY_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;
  var CAMPAIGN_IDENTITY_MAX_AGE_MS = CAMPAIGN_IDENTITY_MAX_AGE_SECONDS * 1000;

  var VISITOR_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;
  var SESSION_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24;
  var SESSION_TIMEOUT_MS = 30 * 60 * 1000;
  var HEARTBEAT_INTERVAL_MS = 30 * 1000;
  var MAX_EXIT_ATTEMPTS_PER_PAGE = 4;

  var WEBSITE_PAGES_SYNC_KEY_PREFIX = "bantico_pages_sync_v1::";
  var WEBSITE_PAGES_SYNC_TTL_MS = 24 * 60 * 60 * 1000;
  var WEBSITE_PAGES_MAX_PER_CHUNK = 25;
  var WEBSITE_PAGES_SYNC_DELAY_MS = 1200;

  var OWNER_PARAM_NAMES = [
    "bnt_owner_uid",
    "bnt_ownerUid",
    "bnt_workspace_id",
    "bnt_business_id",
    "bantico_owner_uid",
    "bantico_workspace_id",
    "bantico_business_id",
    "owner_uid",
    "ownerUid",
    "ownerUidForReads",
    "workspaceId",
    "workspace_id",
    "businessId",
    "business_id",
    "wid"
  ];

  var PROJECT_PARAM_NAMES = [
    "bnt_project_id",
    "bnt_projectId",
    "bantico_project_id",
    "project_id",
    "projectId",
    "projectIdForReads",
    "selectedProjectId",
    "currentProjectId",
    "activeProjectId",
    "p"
  ];

  var CAMPAIGN_ID_PARAM_NAMES = [
    "bnt_campaign_id",
    "bnt_campaignId",
    "bantico_campaign_id",
    "campaign_id",
    "campaignId",
    "trackingCampaignId",
    "currentCampaignId",
    "utm_campaign",
    "ci",
    "c"
  ];

  var CAMPAIGN_SLUG_PARAM_NAMES = [
    "bnt_campaign_slug",
    "bnt_campaignSlug",
    "bantico_campaign_slug",
    "campaign_slug",
    "campaignSlug",
    "cs"
  ];

  var CAMPAIGN_NAME_PARAM_NAMES = [
    "bnt_campaign_name",
    "bnt_campaignName",
    "bantico_campaign_name",
    "campaign_name",
    "campaignName",
    "currentCampaignName",
    "cn"
  ];

  var TARGET_PARAM_NAMES = [
    "bnt_target_id",
    "bnt_targetId",
    "bnt_lead_id",
    "bnt_leadId",
    "bantico_target_id",
    "bantico_lead_id",
    "target_id",
    "targetId",
    "lead_id",
    "leadId",
    "lastTargetId",
    "lastLeadId",
    "tid",
    "lid",
    "t"
  ];

  var LEAD_PARAM_NAMES = [
    "bnt_lead_id",
    "bnt_leadId",
    "bantico_lead_id",
    "lead_id",
    "leadId",
    "lastLeadId",
    "bnt_target_id",
    "bnt_targetId",
    "bantico_target_id",
    "target_id",
    "targetId",
    "lastTargetId",
    "lid",
    "tid",
    "t"
  ];

  var LINK_PARAM_NAMES = [
    "bnt_link_slug",
    "bnt_linkSlug",
    "bnt_link_id",
    "bnt_linkId",
    "bantico_link_slug",
    "bantico_link_id",
    "link_slug",
    "linkSlug",
    "link_id",
    "linkId",
    "trackingLinkId",
    "trackingEntityId",
    "utm_content",
    "ls",
    "li",
    "l"
  ];

  var LINK_ID_PARAM_NAMES = [
    "bnt_link_id",
    "bnt_linkId",
    "bantico_link_id",
    "link_id",
    "linkId",
    "trackingLinkId",
    "trackingEntityId",
    "utm_content",
    "li",
    "l"
  ];

  var LINK_NAME_PARAM_NAMES = [
    "bnt_link_name",
    "bnt_linkName",
    "bantico_link_name",
    "link_name",
    "linkName",
    "link_label",
    "ln"
  ];

  var LINK_VARIANT_PARAM_NAMES = [
    "bnt_link_variant",
    "bnt_linkVariant",
    "bantico_link_variant",
    "link_variant",
    "linkVariant",
    "lv"
  ];

  var LINK_URL_PARAM_NAMES = [
    "bnt_link_url",
    "bnt_linkUrl",
    "bantico_link_url",
    "link_url",
    "linkUrl"
  ];

  var SOURCE_PARAM_NAMES = [
    "bnt_source",
    "bantico_source",
    "sourcePlatform",
    "source",
    "utm_source"
  ];

  var TRACKING_TYPE_PARAM_NAMES = [
    "bnt_tracking_type",
    "bnt_trackingType",
    "bantico_tracking_type",
    "tracking_type",
    "trackingType"
  ];

  var SHORT_LINK_PARAM_NAMES = [
    "b",
    "bnt",
    "bnt_short",
    "bnt_short_id",
    "bntShortId",
    "shortId",
    "short_id"
  ];

  var TRACKING_PARAM_NAMES = {
    bnt_journey: true,
    bantico_journey: true,
    bntJourney: true,

    bnt: true,
    bnt_short: true,
    bnt_short_id: true,
    bntShortId: true,
    shortId: true,
    short_id: true,

    bnt_owner_uid: true,
    bnt_ownerUid: true,
    bnt_workspace_id: true,
    bnt_business_id: true,
    bantico_owner_uid: true,
    bantico_workspace_id: true,
    bantico_business_id: true,

    bnt_project_id: true,
    bnt_projectId: true,
    bantico_project_id: true,

    bnt_campaign_id: true,
    bnt_campaignId: true,
    bantico_campaign_id: true,

    bnt_campaign_slug: true,
    bnt_campaignSlug: true,
    bantico_campaign_slug: true,

    bnt_campaign_name: true,
    bnt_campaignName: true,
    bantico_campaign_name: true,

    bnt_target_id: true,
    bnt_targetId: true,
    bnt_lead_id: true,
    bnt_leadId: true,
    bantico_target_id: true,
    bantico_lead_id: true,

    bnt_link_id: true,
    bnt_linkId: true,
    bnt_link_slug: true,
    bnt_linkSlug: true,
    bantico_link_id: true,
    bantico_link_slug: true,

    bnt_link_name: true,
    bnt_linkName: true,
    bantico_link_name: true,

    bnt_link_variant: true,
    bnt_linkVariant: true,
    bantico_link_variant: true,

    bnt_link_url: true,
    bnt_linkUrl: true,
    bantico_link_url: true,

    bnt_source: true,
    bantico_source: true,

    bnt_tracking_type: true,
    bnt_trackingType: true,
    bantico_tracking_type: true
  };

  var STRICT_OWNER_PARAM_NAMES = [
    "bnt_owner_uid",
    "bnt_ownerUid",
    "bnt_workspace_id",
    "bnt_business_id",
    "bantico_owner_uid",
    "bantico_workspace_id",
    "bantico_business_id"
  ];

  var STRICT_PROJECT_PARAM_NAMES = [
    "bnt_project_id",
    "bnt_projectId",
    "bantico_project_id"
  ];

  var STRICT_CAMPAIGN_ID_PARAM_NAMES = [
    "bnt_campaign_id",
    "bnt_campaignId",
    "bantico_campaign_id"
  ];

  var STRICT_CAMPAIGN_SLUG_PARAM_NAMES = [
    "bnt_campaign_slug",
    "bnt_campaignSlug",
    "bantico_campaign_slug"
  ];

  var STRICT_CAMPAIGN_NAME_PARAM_NAMES = [
    "bnt_campaign_name",
    "bnt_campaignName",
    "bantico_campaign_name"
  ];

  var STRICT_TARGET_PARAM_NAMES = [
    "bnt_target_id",
    "bnt_targetId",
    "bnt_lead_id",
    "bnt_leadId",
    "bantico_target_id",
    "bantico_lead_id"
  ];

  var STRICT_LEAD_PARAM_NAMES = [
    "bnt_lead_id",
    "bnt_leadId",
    "bantico_lead_id",
    "bnt_target_id",
    "bnt_targetId",
    "bantico_target_id"
  ];

  var STRICT_LINK_PARAM_NAMES = [
    "bnt_link_slug",
    "bnt_linkSlug",
    "bnt_link_id",
    "bnt_linkId",
    "bantico_link_slug",
    "bantico_link_id"
  ];

  var STRICT_LINK_ID_PARAM_NAMES = [
    "bnt_link_id",
    "bnt_linkId",
    "bantico_link_id",
    "bnt_link_slug",
    "bnt_linkSlug",
    "bantico_link_slug"
  ];

  var STRICT_LINK_NAME_PARAM_NAMES = [
    "bnt_link_name",
    "bnt_linkName",
    "bantico_link_name"
  ];

  var STRICT_LINK_VARIANT_PARAM_NAMES = [
    "bnt_link_variant",
    "bnt_linkVariant",
    "bantico_link_variant"
  ];

  var STRICT_LINK_URL_PARAM_NAMES = [
    "bnt_link_url",
    "bnt_linkUrl",
    "bantico_link_url"
  ];

  var STRICT_SOURCE_PARAM_NAMES = [
    "bnt_source",
    "bantico_source"
  ];

  var STRICT_TRACKING_TYPE_PARAM_NAMES = [
    "bnt_tracking_type",
    "bnt_trackingType",
    "bantico_tracking_type"
  ];

  function getCurrentBanticoScript() {
    try {
      if (
        document.currentScript &&
        document.currentScript.getAttribute("src") &&
        document.currentScript.getAttribute("src").indexOf("bantico.js") !== -1
      ) {
        return document.currentScript;
      }

      var scripts = document.getElementsByTagName("script");

      for (var i = scripts.length - 1; i >= 0; i--) {
        var src = scripts[i].getAttribute("src") || "";

        if (src.indexOf("bantico.js") !== -1) {
          return scripts[i];
        }
      }
    } catch (_) {}

    return null;
  }

  function getScriptAttribute(name, fallback) {
    var script = getCurrentBanticoScript();
    if (!script) return fallback || "";
    return script.getAttribute(name) || fallback || "";
  }

  function cleanText(value) {
    if (typeof value === "string") return value.trim();
    if (typeof value === "number" || typeof value === "boolean") {
      return String(value).trim();
    }
    return "";
  }

  function readGlobalConfigValue(keys) {
    try {
      for (var i = 0; i < keys.length; i++) {
        var key = keys[i];

        if (typeof window[key] !== "undefined") {
          var direct = cleanText(window[key]);
          if (direct) return direct;
        }
      }

      var configs = [
        window.__BANTICO_CONFIG__,
        window.BANTICO_CONFIG,
        window.banticoConfig
      ];

      for (var c = 0; c < configs.length; c++) {
        var cfg = configs[c];
        if (!cfg || typeof cfg !== "object") continue;

        for (var k = 0; k < keys.length; k++) {
          var cfgValue = cleanText(cfg[keys[k]]);
          if (cfgValue) return cfgValue;
        }
      }
    } catch (_) {}

    return "";
  }

  function readConfigValue(globalKeys, scriptAttrs, fallback) {
    var fromGlobal = readGlobalConfigValue(globalKeys || []);
    if (fromGlobal) return fromGlobal;

    for (var i = 0; i < (scriptAttrs || []).length; i++) {
      var fromScript = cleanText(getScriptAttribute(scriptAttrs[i], ""));
      if (fromScript) return fromScript;
    }

    return fallback || "";
  }

  var TOKEN = readConfigValue(
    [
      "__BANTICO_TOKEN__",
      "BANTICO_TOKEN",
      "NEXT_PUBLIC_BANTICO_TOKEN",
      "token",
      "projectToken",
      "trackingToken"
    ],
    ["data-token", "data-bantico-token", "data-project-token"],
    ""
  );

  var CONFIGURED_OWNER_UID = readConfigValue(
    [
      "__BANTICO_OWNER_UID__",
      "BANTICO_OWNER_UID",
      "ownerUid",
      "ownerUID",
      "ownerUidForReads",
      "workspaceId",
      "businessId"
    ],
    [
      "data-owner-uid",
      "data-owner",
      "data-owner-id",
      "data-owner-uid-for-reads",
      "data-workspace-id",
      "data-business-id"
    ],
    ""
  );

  var CONFIGURED_PROJECT_ID = readConfigValue(
    [
      "__BANTICO_PROJECT_ID__",
      "BANTICO_PROJECT_ID",
      "projectId",
      "projectID",
      "projectIdForReads"
    ],
    [
      "data-project-id",
      "data-project",
      "data-project-slug",
      "data-project-id-for-reads"
    ],
    ""
  );

  var ENDPOINT =
    readConfigValue(
      ["__BANTICO_ENDPOINT__", "BANTICO_ENDPOINT", "endpoint"],
      ["data-endpoint"],
      "https://europe-west3-bantico-4d895.cloudfunctions.net/ingestEvent"
    ) || "https://europe-west3-bantico-4d895.cloudfunctions.net/ingestEvent";

  var DEBUG =
    /(?:\?|&)bantico_debug=1(?:&|$)/.test(window.location.search) ||
    window.location.hostname === "localhost" ||
    window.location.hostname === "127.0.0.1";

  window.__BANTICO_BUILD__ = BUILD;

  function log() {
    if (!DEBUG) return;
    try {
      console.log.apply(console, arguments);
    } catch (_) {}
  }

  function updateDebugState(extra) {
    var next = Object.assign(
      { build: BUILD, endpoint: ENDPOINT },
      window.__BANTICO_DEBUG__ || {},
      extra || {}
    );
    window.__BANTICO_DEBUG__ = next;
    return next;
  }

  function readEarlyShortLinkIdFromCurrentUrl() {
    try {
      var keys = [
        "b",
        "bnt",
        "bnt_short",
        "bnt_short_id",
        "bntShortId",
        "shortId",
        "short_id",
        "banticoShortId",
        "bantico_short_id"
      ];

      var searchParams = new URLSearchParams(window.location.search || "");

      for (var i = 0; i < keys.length; i++) {
        var searchValue = cleanText(searchParams.get(keys[i]));
        if (searchValue && /^[A-Za-z0-9_-]{4,64}$/.test(searchValue)) {
          return searchValue;
        }
      }

      var hash = String(window.location.hash || "").replace(/^#/, "");
      var hashParams = null;

      if (hash) {
        if (hash.charAt(0) === "?") {
          hashParams = new URLSearchParams(hash.slice(1));
        } else if (hash.indexOf("?") !== -1) {
          hashParams = new URLSearchParams(hash.slice(hash.indexOf("?") + 1));
        } else if (hash.indexOf("=") !== -1) {
          hashParams = new URLSearchParams(hash);
        }
      }

      if (hashParams) {
        for (var h = 0; h < keys.length; h++) {
          var hashValue = cleanText(hashParams.get(keys[h]));
          if (hashValue && /^[A-Za-z0-9_-]{4,64}$/.test(hashValue)) {
            return hashValue;
          }
        }
      }
    } catch (_) {}

    return "";
  }

  var EARLY_SHORT_LINK_ID = readEarlyShortLinkIdFromCurrentUrl();

  if (!TOKEN && !EARLY_SHORT_LINK_ID) {
    console.warn("[Bantico] No token found. Add data-token or window.BANTICO_TOKEN.");
    window.__BANTICO_DEBUG__ = {
      build: BUILD,
      error: "missing_token",
      endpoint: ENDPOINT,
      tokenSourcesChecked: [
        "window.BANTICO_TOKEN",
        "window.__BANTICO_TOKEN__",
        "window.__BANTICO_CONFIG__.token",
        "script[data-token]"
      ]
    };
    return;
  }

  if (!TOKEN && EARLY_SHORT_LINK_ID) {
    console.warn(
      "[Bantico] No token found, but short-link id was found. Continuing with short-link resolution."
    );

    updateDebugState({
      warning: "missing_token_but_short_link_present",
      shortId: EARLY_SHORT_LINK_ID,
      shortLinkId: EARLY_SHORT_LINK_ID,
      bntShortId: EARLY_SHORT_LINK_ID
    });
  }

  function safeJsonParse(value) {
    try {
      return JSON.parse(value);
    } catch (_) {
      return null;
    }
  }

  function safeDecodeURIComponent(value) {
    var raw = String(value || "");
    if (!raw) return "";

    try {
      return decodeURIComponent(raw);
    } catch (_) {
      return raw;
    }
  }

  function safeEncodeURIComponent(value) {
    try {
      return encodeURIComponent(value);
    } catch (_) {
      return String(value || "");
    }
  }

  function safeBase64UrlDecode(value) {
    try {
      var raw = String(value || "").trim();
      if (!raw) return "";

      raw = raw.replace(/-/g, "+").replace(/_/g, "/");

      while (raw.length % 4) {
        raw += "=";
      }

      var binary = atob(raw);
      var percentEncoded = "";

      for (var i = 0; i < binary.length; i++) {
        percentEncoded +=
          "%" + ("00" + binary.charCodeAt(i).toString(16)).slice(-2);
      }

      return decodeURIComponent(percentEncoded);
    } catch (_) {
      return "";
    }
  }

  function pickFirstNonEmpty() {
    for (var i = 0; i < arguments.length; i++) {
      var value = cleanText(arguments[i]);
      if (value) return value;
    }
    return "";
  }

  function generateId() {
    if (window.crypto && window.crypto.randomUUID) {
      try {
        return window.crypto.randomUUID();
      } catch (_) {}
    }

    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, function (c) {
      var r = (Math.random() * 16) | 0;
      return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
    });
  }

  function resetPageLifecycleIds() {
    currentPageInstanceId = generateId();
    currentExitEventId = generateId();
    currentExitAttemptCount = 0;
  }

  resetPageLifecycleIds();

  function readWindowNameStore() {
    try {
      var raw = String(window.name || "");
      var index = raw.indexOf(WINDOW_NAME_MARKER);
      if (index === -1) return {};

      var json = raw.slice(index + WINDOW_NAME_MARKER.length);
      var parsed = safeJsonParse(json);
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  function writeWindowNameStore(store) {
    try {
      var raw = String(window.name || "");
      var index = raw.indexOf(WINDOW_NAME_MARKER);
      var prefix = index === -1 ? raw : raw.slice(0, index);
      window.name = prefix + WINDOW_NAME_MARKER + JSON.stringify(store || {});
      return true;
    } catch (_) {
      return false;
    }
  }

  function getWindowNameValue(name) {
    var store = readWindowNameStore();
    return typeof store[name] !== "undefined" ? store[name] : null;
  }

  function setWindowNameValue(name, value) {
    var store = readWindowNameStore();
    store[name] = String(value);
    return writeWindowNameStore(store);
  }

  function removeWindowNameValue(name) {
    var store = readWindowNameStore();
    try {
      delete store[name];
    } catch (_) {}
    writeWindowNameStore(store);
  }

  function canUseLocalStorage() {
    try {
      var key = "__bnt_test_ls__";
      localStorage.setItem(key, "1");
      localStorage.removeItem(key);
      return true;
    } catch (_) {
      return false;
    }
  }

  function canUseSessionStorage() {
    try {
      var key = "__bnt_test_ss__";
      sessionStorage.setItem(key, "1");
      sessionStorage.removeItem(key);
      return true;
    } catch (_) {
      return false;
    }
  }

  function getLocalStorage(name) {
    try {
      var value = localStorage.getItem(name);
      if (value !== null && typeof value !== "undefined") return value;
    } catch (_) {}
    return null;
  }

  function setLocalStorage(name, value) {
    try {
      localStorage.setItem(name, String(value));
      return true;
    } catch (_) {
      return false;
    }
  }

  function removeLocalStorage(name) {
    try {
      localStorage.removeItem(name);
    } catch (_) {}
  }

  function getSessionStorage(name) {
    try {
      var value = sessionStorage.getItem(name);
      if (value !== null && typeof value !== "undefined") return value;
    } catch (_) {}
    return null;
  }

  function setSessionStorage(name, value) {
    try {
      sessionStorage.setItem(name, String(value));
      return true;
    } catch (_) {
      return false;
    }
  }

  function removeSessionStorage(name) {
    try {
      sessionStorage.removeItem(name);
    } catch (_) {}
  }

  function getCookieValues(name) {
    var values = [];

    try {
      var prefix = name + "=";
      var cookies = document.cookie ? document.cookie.split("; ") : [];

      for (var i = 0; i < cookies.length; i++) {
        if (cookies[i].indexOf(prefix) === 0) {
          var raw = cookies[i].slice(prefix.length);

          try {
            values.push(decodeURIComponent(raw));
          } catch (_) {
            values.push(raw);
          }
        }
      }
    } catch (_) {}

    return values;
  }

  function getCookie(name) {
    var values = getCookieValues(name);
    return values.length ? values[0] : null;
  }

  function hostnameIsIp(hostname) {
    return /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname || "");
  }

  function getCookieDomainCandidates(hostname) {
    var candidates = [null];

    if (!hostname || hostname === "localhost" || hostnameIsIp(hostname)) {
      return candidates;
    }

    var parts = hostname.split(".");

    if (parts.length >= 2) {
      candidates.push("." + parts.slice(parts.length - 2).join("."));
    }

    if (parts.length >= 3) {
      candidates.push("." + parts.slice(parts.length - 3).join("."));
    }

    return candidates;
  }

  function setCookieWithBestDomain(name, value, maxAgeSeconds) {
    var hostname = window.location.hostname;
    var candidates = getCookieDomainCandidates(hostname);
    var secure = window.location.protocol === "https:" ? "; Secure" : "";
    var encoded = safeEncodeURIComponent(value);
    var ok = false;

    for (var i = 0; i < candidates.length; i++) {
      var domain = candidates[i];
      var cookie =
        name +
        "=" +
        encoded +
        "; Path=/" +
        "; Max-Age=" +
        maxAgeSeconds +
        "; SameSite=Lax" +
        secure;

      if (domain) {
        cookie += "; Domain=" + domain;
      }

      try {
        document.cookie = cookie;
        if (maxAgeSeconds <= 0) {
          ok = true;
        } else if (getCookieValues(name).indexOf(value) !== -1) {
          ok = true;
        }
      } catch (_) {}
    }

    return ok;
  }

  function clearCookieWithBestDomain(name) {
    var hostname = window.location.hostname;
    var candidates = getCookieDomainCandidates(hostname);
    var secure = window.location.protocol === "https:" ? "; Secure" : "";

    for (var i = 0; i < candidates.length; i++) {
      var domain = candidates[i];
      var cookie =
        name +
        "=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; SameSite=Lax" +
        secure;

      if (domain) {
        cookie += "; Domain=" + domain;
      }

      try {
        document.cookie = cookie;
      } catch (_) {}
    }
  }

  function getPersistedCandidates(name) {
    var out = [];
    var localValue = getLocalStorage(name);
    var sessionValue = getSessionStorage(name);
    var windowNameValue = getWindowNameValue(name);
    var cookieValues = getCookieValues(name);

    if (typeof memoryStorage[name] !== "undefined") out.push(memoryStorage[name]);
    if (localValue !== null && typeof localValue !== "undefined") out.push(localValue);
    if (sessionValue !== null && typeof sessionValue !== "undefined") out.push(sessionValue);
    if (windowNameValue !== null && typeof windowNameValue !== "undefined") out.push(windowNameValue);

    for (var i = 0; i < cookieValues.length; i++) {
      out.push(cookieValues[i]);
    }

    return out;
  }

  function getPersistedValue(name) {
    var candidates = getPersistedCandidates(name);
    return candidates.length ? candidates[0] : "";
  }

  function setPersistedValue(name, value, maxAgeSeconds) {
    var strValue = String(value);
    var ok = false;

    memoryStorage[name] = strValue;

    if (setLocalStorage(name, strValue)) ok = true;
    if (setSessionStorage(name, strValue)) ok = true;
    if (setWindowNameValue(name, strValue)) ok = true;
    if (setCookieWithBestDomain(name, strValue, maxAgeSeconds)) ok = true;

    return ok || memoryStorage[name] === strValue;
  }

  function removePersistedValue(name) {
    try {
      delete memoryStorage[name];
    } catch (_) {}

    removeLocalStorage(name);
    removeSessionStorage(name);
    removeWindowNameValue(name);
    clearCookieWithBestDomain(name);
  }

  function getOrCreateVisitorId() {
    var existingId = getPersistedValue(VISITOR_KEY);

    if (existingId) {
      memoryVisitorId = existingId;
      setPersistedValue(VISITOR_KEY, existingId, VISITOR_MAX_AGE_SECONDS);
      return existingId;
    }

    if (memoryVisitorId) return memoryVisitorId;

    var newId = generateId();
    memoryVisitorId = newId;
    setPersistedValue(VISITOR_KEY, newId, VISITOR_MAX_AGE_SECONDS);

    return newId;
  }

  function buildFingerprint() {
    var parts = [
      navigator.userAgent || "",
      navigator.language || "",
      screen.width + "x" + screen.height,
      screen.colorDepth || "",
      new Date().getTimezoneOffset(),
      navigator.hardwareConcurrency || "",
      navigator.platform || ""
    ];

    var str = parts.join("|");
    var hash = 0;

    for (var i = 0; i < str.length; i++) {
      hash = ((hash << 5) - hash + str.charCodeAt(i)) | 0;
    }

    return "fp_" + Math.abs(hash).toString(36);
  }

  function persistSession(session) {
    if (!session || !session.id) return;

    memorySession = session;
    setPersistedValue(SESSION_KEY, JSON.stringify(session), SESSION_COOKIE_MAX_AGE_SECONDS);
  }

  function getExistingSessionNoPersist() {
    var candidates = getPersistedCandidates(SESSION_KEY);

    for (var i = 0; i < candidates.length; i++) {
      var existing = safeJsonParse(candidates[i]);
      if (existing && existing.id) {
        memorySession = existing;
        return existing;
      }
    }

    if (memorySession && memorySession.id) return memorySession;
    return null;
  }

  function getOrCreateSession() {
    var existing = getExistingSessionNoPersist();

    if (
      existing &&
      existing.id &&
      existing.lastActive &&
      Date.now() - existing.lastActive < SESSION_TIMEOUT_MS
    ) {
      existing.lastActive = Date.now();
      if (!existing.entryAttribution) existing.entryAttribution = null;
      persistSession(existing);
      return { session: existing, isNew: false };
    }

    var next = {
      id: generateId(),
      startedAt: Date.now(),
      lastActive: Date.now(),
      entryAttribution: null,
      campaignAttribution: null
    };

    persistSession(next);
    return { session: next, isNew: true };
  }

  function pickFirstParam(params, names) {
    for (var i = 0; i < names.length; i++) {
      var value = params.get(names[i]);
      if (value) return value;
    }
    return "";
  }

  function readTrackingRouteContext() {
    try {
      var parts = window.location.pathname.split("/").filter(Boolean);
      var index = -1;

      for (var i = 0; i < parts.length; i++) {
        if (parts[i] === "tracking") {
          index = i;
          break;
        }
      }

      if (index === -1) {
        return { ownerUid: "", linkSlug: "", trackingType: "" };
      }

      return {
        ownerUid: cleanText(parts[index + 1] || ""),
        linkSlug: cleanText(parts[index + 2] || ""),
        trackingType: "targeted_campaign"
      };
    } catch (_) {
      return { ownerUid: "", linkSlug: "", trackingType: "" };
    }
  }

  function getHashParams() {
    try {
      var hash = String(window.location.hash || "").replace(/^#/, "");
      if (!hash) return new URLSearchParams("");

      if (hash.charAt(0) === "?") {
        return new URLSearchParams(hash.slice(1));
      }

      var qIndex = hash.indexOf("?");
      if (qIndex !== -1) {
        return new URLSearchParams(hash.slice(qIndex + 1));
      }

      if (hash.indexOf("=") !== -1) {
        return new URLSearchParams(hash);
      }
    } catch (_) {}

    return new URLSearchParams("");
  }

  function looksLikeShortLinkId(value) {
    var clean = cleanText(value);
    if (!clean) return false;

    return /^[A-Za-z0-9_-]{4,64}$/.test(clean);
  }

  function isBanticoShortLinkParamKey(key) {
    var cleanKey = String(key || "");

    for (var i = 0; i < SHORT_LINK_PARAM_NAMES.length; i++) {
      if (cleanKey === SHORT_LINK_PARAM_NAMES[i]) return true;
    }

    return false;
  }

  function readShortLinkIdFromParams(params) {
    try {
      for (var i = 0; i < SHORT_LINK_PARAM_NAMES.length; i++) {
        var value = params.get(SHORT_LINK_PARAM_NAMES[i]);
        if (looksLikeShortLinkId(value)) return cleanText(value);
      }
    } catch (_) {}

    return "";
  }

  function getCurrentShortLinkId() {
    try {
      var searchParams = new URLSearchParams(window.location.search);
      var hashParams = getHashParams();

      return readShortLinkIdFromParams(searchParams) || readShortLinkIdFromParams(hashParams);
    } catch (_) {
      return "";
    }
  }

  function hasBanticoShortLinkSignalInParams(params) {
    try {
      return !!readShortLinkIdFromParams(params);
    } catch (_) {
      return false;
    }
  }

  function isBanticoIdentityParamKey(key) {
    var cleanKey = String(key || "");

    return (
      cleanKey === "bnt_journey" ||
      cleanKey === "bantico_journey" ||
      cleanKey === "bntJourney" ||
      isBanticoShortLinkParamKey(cleanKey) ||
      cleanKey.indexOf("bnt_") === 0 ||
      cleanKey.indexOf("bantico_") === 0
    );
  }

  function hasBanticoIdentitySignalInParams(params) {
    var found = false;

    try {
      params.forEach(function (_, key) {
        if (isBanticoIdentityParamKey(key)) found = true;
      });
    } catch (_) {}

    return found;
  }

  function hasCurrentUrlBanticoIdentitySignal() {
    try {
      var searchParams = new URLSearchParams(window.location.search);
      var hashParams = getHashParams();
      var routeContext = readTrackingRouteContext();

      return !!(
        hasBanticoIdentitySignalInParams(searchParams) ||
        hasBanticoIdentitySignalInParams(hashParams) ||
        hasBanticoShortLinkSignalInParams(searchParams) ||
        hasBanticoShortLinkSignalInParams(hashParams) ||
        (routeContext.ownerUid && routeContext.linkSlug)
      );
    } catch (_) {
      return false;
    }
  }

  function emptyLinkMeta() {
    return {
      link_id: "",
      link_name: "",
      link_variant: "",
      link_url: "",
      link_slug: ""
    };
  }

  function emptyLeadMeta() {
    return {
      leadId: "",
      targetId: ""
    };
  }

  function emptyCampaignMeta() {
    return {
      campaign_id: "",
      campaign_slug: "",
      campaign_name: "",
      link_slug: "",
      owner_uid: "",
      project_id: "",
      tracking_type: ""
    };
  }

  function readJourneyParamFromUrl() {
    try {
      var searchParams = new URLSearchParams(window.location.search);
      var hashParams = getHashParams();
      var encoded =
        searchParams.get("bnt_journey") ||
        searchParams.get("bantico_journey") ||
        searchParams.get("bntJourney") ||
        hashParams.get("bnt_journey") ||
        hashParams.get("bantico_journey") ||
        hashParams.get("bntJourney") ||
        "";

      if (!encoded) return null;

      var directDecoded = safeDecodeURIComponent(encoded);
      var directParsed =
        directDecoded && directDecoded.charAt(0) === "{"
          ? safeJsonParse(directDecoded)
          : null;

      if (directParsed && typeof directParsed === "object") return directParsed;

      var decoded = safeBase64UrlDecode(encoded);
      var parsed = decoded ? safeJsonParse(decoded) : null;

      if (!parsed || typeof parsed !== "object") return null;
      return parsed;
    } catch (_) {
      return null;
    }
  }

  function getCurrentPath() {
    return window.location.pathname + window.location.search;
  }

  function getCurrentTitle() {
    return document.title || "";
  }

  function hasRealCampaignIdentity(identity) {
    if (!identity) return false;

    return !!(
      cleanText(identity.campaignId) ||
      cleanText(identity.trackingCampaignId) ||
      cleanText(identity.currentCampaignId) ||
      cleanText(identity.campaignSlug) ||
      cleanText(identity.linkSlug) ||
      cleanText(identity.linkId) ||
      cleanText(identity.trackingLinkId) ||
      cleanText(identity.trackingEntityId) ||
      cleanText(identity.shortId) ||
      cleanText(identity.shortLinkId) ||
      cleanText(identity.bntShortId) ||
      cleanText(identity.targetId) ||
      cleanText(identity.leadId) ||
      cleanText(identity.lastTargetId) ||
      cleanText(identity.lastLeadId) ||
      cleanText(identity.trackingType) === "targeted_campaign" ||
      cleanText(identity.trackingType) === "open_campaign" ||
      cleanText(identity.trackingType) === "campaign"
    );
  }

  function normalizeCampaignIdentity(identity) {
    var raw = identity || {};

    var campaignId = pickFirstNonEmpty(
      raw.campaignId,
      raw.trackingCampaignId,
      raw.currentCampaignId,
      raw.campaign_id
    );

    var campaignSlug = pickFirstNonEmpty(
      raw.campaignSlug,
      raw.currentCampaignSlug,
      raw.campaign_slug
    );

    var campaignName = pickFirstNonEmpty(
      raw.campaignName,
      raw.currentCampaignName,
      raw.campaign_name
    );

    var shortId = pickFirstNonEmpty(
      raw.shortId,
      raw.shortLinkId,
      raw.bntShortId,
      raw.bnt_short_id,
      raw.short_id,
      raw.b,
      raw.bnt
    );

    var linkSlug = pickFirstNonEmpty(
      raw.linkSlug,
      raw.linkId,
      raw.trackingLinkId,
      raw.trackingEntityId,
      raw.currentLinkSlug,
      raw.currentLinkId,
      raw.link_slug,
      raw.link_id,
      shortId
    );

    var targetId = pickFirstNonEmpty(
      raw.targetId,
      raw.lastTargetId,
      raw.leadId,
      raw.lastLeadId,
      raw.target_id,
      raw.lead_id
    );

    var leadId = pickFirstNonEmpty(raw.leadId, raw.lastLeadId, raw.lead_id, targetId);

    var ownerUid = pickFirstNonEmpty(
      raw.ownerUid,
      raw.ownerUidForReads,
      raw.workspaceId,
      raw.businessId,
      raw.owner_uid,
      raw.workspace_id,
      raw.business_id,
      CONFIGURED_OWNER_UID
    );

    var projectId = pickFirstNonEmpty(
      raw.projectId,
      raw.projectIdForReads,
      raw.project_id,
      CONFIGURED_PROJECT_ID
    );

    var sourcePlatform = pickFirstNonEmpty(
      raw.sourcePlatform,
      raw.source,
      raw.utm_source,
      "tracked_link"
    );

    var trackingType = pickFirstNonEmpty(
      raw.trackingType,
      raw.tracking_type,
      raw.type,
      hasRealCampaignIdentity(raw) ? "targeted_campaign" : ""
    );

    var storedAt = Number(raw.storedAt || raw.createdAt || Date.now());

    return {
      identitySource: "bantico",
      targetId: targetId,
      leadId: leadId,
      lastTargetId: targetId,
      lastLeadId: leadId,

      campaignId: campaignId,
      trackingCampaignId: campaignId,
      currentCampaignId: campaignId,

      campaignSlug: campaignSlug,
      campaignName: safeDecodeURIComponent(campaignName),

      linkSlug: linkSlug,
      linkId: linkSlug,
      trackingLinkId: linkSlug,
      trackingEntityId: linkSlug,

      shortId: shortId,
      shortLinkId: shortId,
      bntShortId: shortId,

      sourcePlatform: sourcePlatform,

      ownerUid: ownerUid,
      ownerUidForReads: ownerUid,
      workspaceId: ownerUid,
      businessId: ownerUid,

      projectId: projectId,
      projectIdForReads: projectId,

      trackingType: trackingType,

      landingUrl: cleanText(raw.landingUrl) || window.location.href,
      landingPath: cleanText(raw.landingPath) || getCurrentPath(),

      storedAt: storedAt || Date.now(),
      lastSeenAt: Date.now()
    };
  }

  function normalizeJourneyParamToIdentity(journeyParam) {
    if (!journeyParam || typeof journeyParam !== "object") return null;
    return normalizeCampaignIdentity(journeyParam);
  }

  function readCampaignIdentityFromDirectParams() {
    try {
      var params = new URLSearchParams(window.location.search);
      var hashParams = getHashParams();
      var routeContext = readTrackingRouteContext();

      var shortLinkId =
        readShortLinkIdFromParams(params) ||
        readShortLinkIdFromParams(hashParams);

      var hasBanticoSignal =
        hasBanticoIdentitySignalInParams(params) ||
        hasBanticoIdentitySignalInParams(hashParams) ||
        !!shortLinkId ||
        (routeContext.ownerUid && routeContext.linkSlug);

      if (!hasBanticoSignal) return null;

      function pick(names) {
        return pickFirstParam(params, names) || pickFirstParam(hashParams, names);
      }

      var candidate = {
        targetId: pick(STRICT_TARGET_PARAM_NAMES),
        leadId: pick(STRICT_LEAD_PARAM_NAMES),

        campaignId: pick(STRICT_CAMPAIGN_ID_PARAM_NAMES),
        campaignSlug: pick(STRICT_CAMPAIGN_SLUG_PARAM_NAMES),
        campaignName: pick(STRICT_CAMPAIGN_NAME_PARAM_NAMES),

        shortId: shortLinkId,
        shortLinkId: shortLinkId,
        bntShortId: shortLinkId,

        linkSlug: pick(STRICT_LINK_PARAM_NAMES) || routeContext.linkSlug || shortLinkId,
        linkId: pick(STRICT_LINK_ID_PARAM_NAMES) || routeContext.linkSlug || shortLinkId,
        trackingLinkId: pick(STRICT_LINK_ID_PARAM_NAMES) || routeContext.linkSlug || shortLinkId,
        trackingEntityId: pick(STRICT_LINK_ID_PARAM_NAMES) || routeContext.linkSlug || shortLinkId,

        sourcePlatform: pick(STRICT_SOURCE_PARAM_NAMES),

        ownerUid:
          pick(STRICT_OWNER_PARAM_NAMES) ||
          routeContext.ownerUid ||
          CONFIGURED_OWNER_UID,

        projectId:
          pick(STRICT_PROJECT_PARAM_NAMES) ||
          CONFIGURED_PROJECT_ID,

        trackingType:
          pick(STRICT_TRACKING_TYPE_PARAM_NAMES) ||
          routeContext.trackingType ||
          (shortLinkId ? "targeted_campaign" : ""),

        landingUrl: window.location.href,
        landingPath: getCurrentPath(),
        storedAt: Date.now(),
        lastSeenAt: Date.now()
      };

      if (!hasRealCampaignIdentity(candidate)) return null;
      return normalizeCampaignIdentity(candidate);
    } catch (_) {
      return null;
    }
  }

  function readCampaignIdentityFromUrl() {
    var journeyParam = readJourneyParamFromUrl();

    if (journeyParam) {
      var journeyIdentity = normalizeJourneyParamToIdentity(journeyParam);
      if (journeyIdentity && hasRealCampaignIdentity(journeyIdentity)) {
        return journeyIdentity;
      }
    }

    return readCampaignIdentityFromDirectParams();
  }

  function isStoredCampaignIdentityExpired(identity) {
    if (!identity) return true;
    var storedAt = Number(identity.storedAt || 0);
    if (!storedAt) return false;
    return Date.now() - storedAt > CAMPAIGN_IDENTITY_MAX_AGE_MS;
  }

  function loadCampaignIdentityFromPersistence() {
    if (memoryCampaignIdentity && hasRealCampaignIdentity(memoryCampaignIdentity)) {
      if (!isStoredCampaignIdentityExpired(memoryCampaignIdentity)) {
        return normalizeCampaignIdentity(memoryCampaignIdentity);
      }
    }

    var candidates = getPersistedCandidates(CAMPAIGN_IDENTITY_KEY);
    var best = null;
    var bestSeenAt = 0;

    for (var i = 0; i < candidates.length; i++) {
      var parsed = safeJsonParse(candidates[i]);
      if (!parsed || typeof parsed !== "object") continue;
      if (!hasRealCampaignIdentity(parsed)) continue;
      if (isStoredCampaignIdentityExpired(parsed)) continue;

      var normalized = normalizeCampaignIdentity(parsed);
      var seenAt = Number(normalized.lastSeenAt || normalized.storedAt || 0);

      if (!best || seenAt >= bestSeenAt) {
        best = normalized;
        bestSeenAt = seenAt;
      }
    }

    if (best) {
      memoryCampaignIdentity = best;
      setPersistedValue(
        CAMPAIGN_IDENTITY_KEY,
        JSON.stringify(best),
        CAMPAIGN_IDENTITY_MAX_AGE_SECONDS
      );
      return best;
    }

    return null;
  }

  function saveCampaignIdentity(identity) {
    if (!identity) return false;

    var normalized = normalizeCampaignIdentity(identity);
    if (!hasRealCampaignIdentity(normalized)) return false;

    normalized.identitySource = "bantico";
    normalized.lastSeenAt = Date.now();
    if (!normalized.storedAt) normalized.storedAt = Date.now();

    memoryCampaignIdentity = normalized;

    var ok = setPersistedValue(
      CAMPAIGN_IDENTITY_KEY,
      JSON.stringify(normalized),
      CAMPAIGN_IDENTITY_MAX_AGE_SECONDS
    );

    updateDebugState({
      campaignIdentityStored: ok,
      campaignIdentity: normalized,
      campaignIdentitySource: "saved"
    });

    log("[Bantico] sticky campaign identity stored:", normalized);

    return ok;
  }

  function forceNewSessionOnFreshCampaignClick(identity) {
    if (!identity || !hasRealCampaignIdentity(identity)) return;

    saveCampaignIdentity(identity);
    updateSessionCampaignFromIdentity(identity);

    removePersistedValue(SESSION_KEY);
    memorySession = null;
  }

  function getCampaignIdentity() {
    var fromUrl = readCampaignIdentityFromUrl();

    if (fromUrl) {
      forceNewSessionOnFreshCampaignClick(fromUrl);
      return fromUrl;
    }

    return loadCampaignIdentityFromPersistence();
  }

  function updateSessionCampaignFromIdentity(identity) {
    if (!identity || !hasRealCampaignIdentity(identity)) return;

    var existingSession = getExistingSessionNoPersist();
    if (!existingSession || !existingSession.id) return;

    existingSession.campaignAttribution = normalizeCampaignIdentity(identity);
    existingSession.lastActive = Date.now();
    persistSession(existingSession);
  }

  function bootstrapStickyCampaignIdentity() {
    var fromUrl = readCampaignIdentityFromUrl();

    if (fromUrl) {
      saveCampaignIdentity(fromUrl);
      updateDebugState({
        bootstrapIdentityFound: true,
        bootstrapIdentitySource: "url",
        bootstrapIdentity: fromUrl
      });
      return fromUrl;
    }

    var fromStorage = loadCampaignIdentityFromPersistence();

    updateDebugState({
      bootstrapIdentityFound: !!fromStorage,
      bootstrapIdentitySource: fromStorage ? "persistence" : "none",
      bootstrapIdentity: fromStorage || null
    });

    return fromStorage;
  }

  function hasBanticoTrackingParams(params) {
    var found = false;

    try {
      params.forEach(function (_, key) {
        if (TRACKING_PARAM_NAMES[key]) found = true;
        if (isBanticoShortLinkParamKey(key) && looksLikeShortLinkId(params.get(key))) found = true;
        if (key.indexOf("bnt_") === 0 || key.indexOf("bantico_") === 0) found = true;
        if (key === "bntJourney") found = true;
      });
    } catch (_) {}

    return found;
  }

  function cleanTrackingParamsFromUrl() {
    try {
      var params = new URLSearchParams(window.location.search);
      var hasTrackingParams = hasBanticoTrackingParams(params);
      var toDelete = [];

      if (!hasTrackingParams) return;

      params.forEach(function (_, key) {
        if (
          TRACKING_PARAM_NAMES[key] ||
          (isBanticoShortLinkParamKey(key) && looksLikeShortLinkId(params.get(key))) ||
          key.indexOf("bnt_") === 0 ||
          key.indexOf("bantico_") === 0 ||
          key === "bntJourney"
        ) {
          toDelete.push(key);
        }
      });

      if (!toDelete.length) return;

      for (var i = 0; i < toDelete.length; i++) {
        params.delete(toDelete[i]);
      }

      var newSearch = params.toString();
      var newUrl =
        window.location.pathname +
        (newSearch ? "?" + newSearch : "") +
        window.location.hash;

      isCleaningTrackingUrl = true;
      window.history.replaceState(null, "", newUrl);

      lastObservedUrl = window.location.href;
      lastTrackedUrl = window.location.href;

      setTimeout(function () {
        isCleaningTrackingUrl = false;
      }, 30);
    } catch (_) {
      isCleaningTrackingUrl = false;
    }
  }

  function parseUtm() {
    var params = new URLSearchParams(window.location.search);

    return {
      utm_source: params.get("utm_source") || "",
      utm_medium: params.get("utm_medium") || "",
      utm_campaign: params.get("utm_campaign") || "",
      utm_content: params.get("utm_content") || "",
      utm_term: params.get("utm_term") || ""
    };
  }

  function parseLinkMeta() {
    if (!hasCurrentUrlBanticoIdentitySignal()) {
      return emptyLinkMeta();
    }

    var params = new URLSearchParams(window.location.search);
    var hashParams = getHashParams();
    var routeContext = readTrackingRouteContext();

    function pick(names) {
      return pickFirstParam(params, names) || pickFirstParam(hashParams, names);
    }

    var linkSlug = pick(STRICT_LINK_PARAM_NAMES) || routeContext.linkSlug;

    return {
      link_id: pick(STRICT_LINK_ID_PARAM_NAMES) || linkSlug,
      link_name: pick(STRICT_LINK_NAME_PARAM_NAMES),
      link_variant: pick(STRICT_LINK_VARIANT_PARAM_NAMES),
      link_url: pick(STRICT_LINK_URL_PARAM_NAMES),
      link_slug: linkSlug
    };
  }

  function parseCampaignMeta() {
    if (!hasCurrentUrlBanticoIdentitySignal()) {
      return emptyCampaignMeta();
    }

    var params = new URLSearchParams(window.location.search);
    var hashParams = getHashParams();
    var routeContext = readTrackingRouteContext();

    function pick(names) {
      return pickFirstParam(params, names) || pickFirstParam(hashParams, names);
    }

    return {
      campaign_id: pick(STRICT_CAMPAIGN_ID_PARAM_NAMES),
      campaign_slug: pick(STRICT_CAMPAIGN_SLUG_PARAM_NAMES),
      campaign_name: pick(STRICT_CAMPAIGN_NAME_PARAM_NAMES),
      link_slug: pick(STRICT_LINK_PARAM_NAMES) || routeContext.linkSlug,
      owner_uid: pick(STRICT_OWNER_PARAM_NAMES) || routeContext.ownerUid,
      project_id: pick(STRICT_PROJECT_PARAM_NAMES),
      tracking_type: pick(STRICT_TRACKING_TYPE_PARAM_NAMES) || routeContext.trackingType
    };
  }

  function parseLeadMeta() {
    if (!hasCurrentUrlBanticoIdentitySignal()) {
      return emptyLeadMeta();
    }

    var params = new URLSearchParams(window.location.search);
    var hashParams = getHashParams();

    return {
      leadId:
        pickFirstParam(params, STRICT_LEAD_PARAM_NAMES) ||
        pickFirstParam(hashParams, STRICT_LEAD_PARAM_NAMES),

      targetId:
        pickFirstParam(params, STRICT_TARGET_PARAM_NAMES) ||
        pickFirstParam(hashParams, STRICT_TARGET_PARAM_NAMES)
    };
  }

  function toCamelCase(value) {
    return String(value || "").replace(/-([a-zA-Z0-9])/g, function (_, letter) {
      return letter.toUpperCase();
    });
  }

  function normalizeDataAttributePropName(rawName) {
    var name = String(rawName || "").trim().toLowerCase();
    if (!name) return "";

    var aliases = {
      "custom-event-name": "customEventName",
      "current-link-id": "currentLinkId",
      "current-link-name": "currentLinkName",
      "current-link-variant": "currentLinkVariant",
      "current-link-url": "currentLinkUrl",
      "current-link-slug": "currentLinkSlug",
      "current-campaign-id": "currentCampaignId",
      "current-campaign-slug": "currentCampaignSlug",
      "current-campaign-name": "currentCampaignName",
      "tracking-campaign-id": "trackingCampaignId",
      tracking_campaign_id: "trackingCampaignId",
      "target-id": "targetId",
      target_id: "targetId",
      "lead-id": "leadId",
      lead_id: "leadId",
      "last-target-id": "lastTargetId",
      last_target_id: "lastTargetId",
      "last-lead-id": "lastLeadId",
      last_lead_id: "lastLeadId",
      "owner-uid": "ownerUid",
      owner_uid: "ownerUid",
      "owner-uid-for-reads": "ownerUidForReads",
      owner_uid_for_reads: "ownerUidForReads",
      "workspace-id": "workspaceId",
      workspace_id: "workspaceId",
      "business-id": "businessId",
      business_id: "businessId",
      "project-id": "projectId",
      project_id: "projectId",
      "project-id-for-reads": "projectIdForReads",
      project_id_for_reads: "projectIdForReads",
      "utm-source": "utm_source",
      "utm-medium": "utm_medium",
      "utm-campaign": "utm_campaign",
      "utm-content": "utm_content",
      "utm-term": "utm_term"
    };

    if (aliases[name]) return aliases[name];
    if (name.indexOf("utm_") === 0) return name;
    return toCamelCase(name);
  }

  function coerceDataAttributeValue(value) {
    if (value === "true") return true;
    if (value === "false") return false;
    if (value === "null") return null;
    if (value === "undefined") return undefined;

    if (/^-?\d+(\.\d+)?$/.test(value)) {
      var num = Number(value);
      if (!isNaN(num) && isFinite(num)) return num;
    }

    if (
      (value.charAt(0) === "{" && value.charAt(value.length - 1) === "}") ||
      (value.charAt(0) === "[" && value.charAt(value.length - 1) === "]")
    ) {
      var parsed = safeJsonParse(value);
      if (parsed !== null) return parsed;
    }

    return value;
  }

  function extractTrackingPropsFromElement(element) {
    var props = {};
    if (!element || !element.attributes) return props;

    for (var i = 0; i < element.attributes.length; i++) {
      var attr = element.attributes[i];
      var name = attr && attr.name ? attr.name : "";

      if (!name || name.indexOf("data-bantico-") !== 0) continue;
      if (name === "data-bantico-event") continue;

      var rawPropName = name.slice("data-bantico-".length);
      var propName = normalizeDataAttributePropName(rawPropName);
      if (!propName) continue;

      var value = coerceDataAttributeValue(attr.value);
      if (typeof value === "undefined") continue;

      props[propName] = value;
    }

    return props;
  }

  function getClosestTrackingElement(eventTarget) {
    var target = eventTarget;
    if (!target) return null;
    if (target.nodeType === 3) target = target.parentElement;
    if (!target || !target.closest) return null;
    return target.closest("[data-bantico-event]");
  }

  function parseReferrerSource(referrer) {
    if (!referrer) return "direct";

    try {
      var host = new URL(referrer).hostname.replace(/^www\./, "");
      var known = {
        "google.com": "google",
        "google.co": "google",
        "bing.com": "bing",
        "yahoo.com": "yahoo",
        "duckduckgo.com": "duckduckgo",
        "reddit.com": "reddit",
        "twitter.com": "twitter",
        "x.com": "twitter",
        "linkedin.com": "linkedin",
        "facebook.com": "facebook",
        "instagram.com": "instagram",
        "youtube.com": "youtube",
        "tiktok.com": "tiktok",
        "github.com": "github",
        "producthunt.com": "producthunt",
        "hackernews.com": "hackernews",
        "news.ycombinator.com": "hackernews",
        "chatgpt.com": "chatgpt",
        "perplexity.ai": "perplexity",
        "claude.ai": "claude",
        "vercel.com": "vercel"
      };

      for (var k in known) {
        if (host.indexOf(k) !== -1) return known[k];
      }

      return host;
    } catch (_) {
      return "direct";
    }
  }

  function isSearchLikeSource(source) {
    return (
      source === "google" ||
      source === "bing" ||
      source === "yahoo" ||
      source === "duckduckgo" ||
      source === "chatgpt" ||
      source === "perplexity" ||
      source === "claude"
    );
  }

  function deriveLinkAttribution(referrer, utm) {
    var linkMeta = parseLinkMeta();
    var currentPath = getCurrentPath();
    var currentUrl = window.location.href;
    var inferredSource = utm.utm_source || parseReferrerSource(referrer);

    var result = {
      entrySource: inferredSource || "direct",
      entryReferrer: referrer || "",
      landingPath: currentPath,
      landingUrl: currentUrl,
      landingTitle: getCurrentTitle(),
      entryLinkType: "landing",
      entryLinkId: "",
      entryLinkLabel: currentPath || "/",
      entryLinkUrl: currentUrl,
      entryLinkVariant: linkMeta.link_variant || utm.utm_medium || "",
      entryLinkContent: utm.utm_content || ""
    };

    var hasExplicitTrackedLink =
      !!linkMeta.link_id ||
      !!linkMeta.link_name ||
      !!linkMeta.link_url ||
      !!linkMeta.link_slug;

    if (hasExplicitTrackedLink) {
      result.entryLinkType = "tracked";
      result.entryLinkId = linkMeta.link_id || linkMeta.link_slug || "";
      result.entryLinkLabel =
        linkMeta.link_name ||
        utm.utm_content ||
        utm.utm_medium ||
        linkMeta.link_id ||
        linkMeta.link_slug ||
        "";
      result.entryLinkUrl = linkMeta.link_url || currentUrl;
      return result;
    }

    if (inferredSource === "direct") return result;

    if (isSearchLikeSource(inferredSource)) {
      result.entryLinkType = "landing";
      result.entryLinkLabel = currentPath || "/";
      result.entryLinkUrl = currentUrl;
      return result;
    }

    if (referrer) {
      result.entryLinkType = "referrer";
      result.entryLinkLabel = referrer;
      result.entryLinkUrl = referrer;
      return result;
    }

    return result;
  }

  function ensureSessionEntryAttribution(session, referrer, utm) {
    if (!session.entryAttribution) {
      session.entryAttribution = deriveLinkAttribution(referrer, utm);
      persistSession(session);
    }

    return session.entryAttribution;
  }

  function ensureSessionCampaignAttribution(session, campaignIdentity) {
    var existing = session && session.campaignAttribution ? session.campaignAttribution : null;

    var hasFreshIdentity =
      campaignIdentity && hasRealCampaignIdentity(campaignIdentity);

    var hasExistingIdentity =
      existing && hasRealCampaignIdentity(existing);

    if (!hasFreshIdentity && hasExistingIdentity) {
      return existing;
    }

    if (!hasFreshIdentity) {
      if (session && session.campaignAttribution) {
        session.campaignAttribution = null;
        persistSession(session);
      }

      return null;
    }

    var normalized = normalizeCampaignIdentity(campaignIdentity);

    session.campaignAttribution = {
      campaignId: normalized.campaignId || "",
      trackingCampaignId: normalized.campaignId || "",
      currentCampaignId: normalized.campaignId || "",

      campaignSlug: normalized.campaignSlug || "",
      campaignName: safeDecodeURIComponent(normalized.campaignName || ""),

      linkSlug: normalized.linkSlug || "",
      linkId: normalized.linkId || normalized.linkSlug || "",
      trackingLinkId: normalized.trackingLinkId || normalized.linkSlug || "",
      trackingEntityId: normalized.trackingEntityId || normalized.linkSlug || "",

      shortId: normalized.shortId || normalized.shortLinkId || "",
      shortLinkId: normalized.shortId || normalized.shortLinkId || "",
      bntShortId: normalized.shortId || normalized.shortLinkId || "",

      leadId: normalized.leadId || "",
      targetId: normalized.targetId || "",
      lastLeadId: normalized.leadId || "",
      lastTargetId: normalized.targetId || "",

      ownerUid: normalized.ownerUid || CONFIGURED_OWNER_UID || "",
      ownerUidForReads: normalized.ownerUid || CONFIGURED_OWNER_UID || "",
      workspaceId: normalized.ownerUid || CONFIGURED_OWNER_UID || "",
      businessId: normalized.ownerUid || CONFIGURED_OWNER_UID || "",

      projectId: normalized.projectId || CONFIGURED_PROJECT_ID || "",
      projectIdForReads: normalized.projectId || CONFIGURED_PROJECT_ID || "",

      trackingType: normalized.trackingType || "targeted_campaign",
      updatedAt: Date.now()
    };

    persistSession(session);
    return session.campaignAttribution;
  }

  function getDevice() {
    var ua = navigator.userAgent || "";
    if (/tablet|ipad|playbook|silk/i.test(ua)) return "tablet";
    if (/mobile|iphone|ipod|android|blackberry|mini|windows\sce|palm/i.test(ua)) {
      return "mobile";
    }
    return "desktop";
  }

  function getBrowser() {
    var ua = navigator.userAgent || "";

    if (navigator.brave && typeof navigator.brave.isBrave === "function") {
      return "Brave";
    }

    if (ua.indexOf("Chrome") > -1 && ua.indexOf("Edg") === -1) return "Chrome";
    if (ua.indexOf("Safari") > -1 && ua.indexOf("Chrome") === -1) return "Safari";
    if (ua.indexOf("Firefox") > -1) return "Firefox";
    if (ua.indexOf("Edg") > -1) return "Edge";

    return "Other";
  }

  function getOS() {
    var ua = navigator.userAgent || "";
    var platform = navigator.platform || "";
    var maxTouchPoints = navigator.maxTouchPoints || 0;

    if (/windows phone/i.test(ua)) return "Windows Phone";
    if (/windows nt/i.test(ua)) return "Windows";
    if (/android/i.test(ua)) return "Android";
    if (/ipad|iphone|ipod/i.test(ua)) return "iOS";
    if (platform === "MacIntel" && maxTouchPoints > 1) return "iPadOS";
    if (/mac os x/i.test(ua) || /macintosh/i.test(ua)) return "macOS";
    if (/cros/i.test(ua)) return "ChromeOS";
    if (/linux/i.test(ua)) return "Linux";

    return "Other";
  }

  function getPagesSyncStorageKey() {
    return WEBSITE_PAGES_SYNC_KEY_PREFIX + window.location.hostname;
  }

  function shouldRunWebsitePagesSync() {
    var raw = getPersistedValue(getPagesSyncStorageKey());
    var last = raw ? Number(raw) : 0;
    return !last || Date.now() - last > WEBSITE_PAGES_SYNC_TTL_MS;
  }

  function markWebsitePagesSyncRan() {
    setPersistedValue(getPagesSyncStorageKey(), String(Date.now()), WEBSITE_PAGES_SYNC_TTL_MS / 1000);
  }

  function toAbsoluteUrl(url, base) {
    try {
      return new URL(url, base).toString();
    } catch (_) {
      return "";
    }
  }

  function normalizePageUrl(rawUrl) {
    try {
      var url = new URL(rawUrl, window.location.origin);
      if (url.origin !== window.location.origin) return null;

      var path = url.pathname || "/";
      if (!path.startsWith("/")) path = "/" + path;

      return {
        url: url.origin + path,
        path: path
      };
    } catch (_) {
      return null;
    }
  }

  function chunkArray(items, size) {
    var out = [];
    for (var i = 0; i < items.length; i += size) {
      out.push(items.slice(i, i + size));
    }
    return out;
  }

  function extractLocsFromXml(xmlText) {
    try {
      var parser = new DOMParser();
      var xml = parser.parseFromString(xmlText, "application/xml");
      var locs = xml.getElementsByTagName("loc");
      var results = [];

      for (var i = 0; i < locs.length; i++) {
        var value = (locs[i].textContent || "").trim();
        if (value) results.push(value);
      }

      return results;
    } catch (_) {
      return [];
    }
  }

  function extractSitemapsFromRobots(robotsText) {
    var lines = String(robotsText || "").split(/\r?\n/);
    var found = [];

    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (!/^sitemap:/i.test(line)) continue;

      var sitemapUrl = line.replace(/^sitemap:\s*/i, "").trim();
      if (sitemapUrl) found.push(sitemapUrl);
    }

    return found;
  }

  function fetchText(url) {
    return fetch(url, {
      method: "GET",
      credentials: "omit",
      cache: "no-store"
    }).then(function (res) {
      if (!res.ok) {
        throw new Error("Failed to fetch " + url + " (" + res.status + ")");
      }
      return res.text();
    });
  }

  function collectSitemapUrls(sitemapUrl, seen, depth) {
    depth = depth || 0;
    if (depth > 5) return Promise.resolve([]);

    var absolute = toAbsoluteUrl(sitemapUrl, window.location.origin);
    if (!absolute || seen[absolute]) return Promise.resolve([]);

    seen[absolute] = true;

    return fetchText(absolute)
      .then(function (xmlText) {
        var lower = xmlText.toLowerCase();

        if (lower.indexOf("<sitemapindex") !== -1) {
          var nested = extractLocsFromXml(xmlText);

          return Promise.all(
            nested.map(function (nextUrl) {
              return collectSitemapUrls(nextUrl, seen, depth + 1);
            })
          ).then(function (groups) {
            var merged = [];
            for (var i = 0; i < groups.length; i++) {
              merged = merged.concat(groups[i]);
            }
            return merged;
          });
        }

        if (lower.indexOf("<urlset") !== -1) {
          return extractLocsFromXml(xmlText);
        }

        return [];
      })
      .catch(function () {
        return [];
      });
  }

  function resolveSitemapUrls() {
    var robotsUrl = window.location.origin + "/robots.txt";
    var defaultSitemapUrl = window.location.origin + "/sitemap.xml";

    return fetchText(robotsUrl)
      .then(function (robotsText) {
        var sitemapUrls = extractSitemapsFromRobots(robotsText);
        if (sitemapUrls.length) return sitemapUrls;
        return [defaultSitemapUrl];
      })
      .catch(function () {
        return [defaultSitemapUrl];
      });
  }

  function sendBeaconFallback(body) {
    try {
      if (navigator.sendBeacon) {
        return navigator.sendBeacon(
          ENDPOINT,
          new Blob([body], { type: "text/plain;charset=UTF-8" })
        );
      }
    } catch (_) {}

    return false;
  }

  function fireAndForget(body, options) {
    var preferBeacon = !!(options && options.preferBeacon);

    if (preferBeacon) {
      try {
        if (navigator.sendBeacon) {
          var beaconOk = navigator.sendBeacon(
            ENDPOINT,
            new Blob([body], { type: "text/plain;charset=UTF-8" })
          );

          updateDebugState({
            lastTransportMethod: "sendBeacon",
            lastTransportOk: !!beaconOk
          });

          if (beaconOk) return;
        }
      } catch (beaconErr) {
        updateDebugState({
          lastTransportMethod: "sendBeacon",
          lastTransportOk: false,
          lastTransportError:
            beaconErr && beaconErr.message ? beaconErr.message : String(beaconErr)
        });
      }
    }

    try {
      fetch(ENDPOINT, {
        method: "POST",
        mode: "cors",
        credentials: "omit",
        headers: { "Content-Type": "text/plain;charset=UTF-8" },
        body: body
      })
        .then(function (res) {
          updateDebugState({
            lastTransportMethod: "fetch_cors",
            lastTransportOk: res.ok,
            lastTransportStatus: res.status
          });

          log("[Bantico] ingest status:", res.status);

          return res
            .text()
            .then(function (text) {
              log("[Bantico] ingest response:", text);
            })
            .catch(function () {});
        })
        .catch(function (fetchErr) {
          updateDebugState({
            lastTransportMethod: "fetch_cors",
            lastTransportOk: false,
            lastTransportError:
              fetchErr && fetchErr.message ? fetchErr.message : String(fetchErr)
          });

          var ok = sendBeaconFallback(body);

          updateDebugState({
            lastFallbackTransportMethod: "sendBeacon",
            lastFallbackTransportOk: !!ok
          });
        });

      updateDebugState({
        lastTransportMethod: "fetch_cors",
        lastTransportQueued: true
      });

      return;
    } catch (fetchSyncErr) {
      updateDebugState({
        lastTransportMethod: "fetch_cors",
        lastTransportOk: false,
        lastTransportError:
          fetchSyncErr && fetchSyncErr.message
            ? fetchSyncErr.message
            : String(fetchSyncErr)
      });
    }

    var fallbackOk = sendBeaconFallback(body);

    updateDebugState({
      lastTransportMethod: "sendBeacon_final",
      lastTransportOk: !!fallbackOk
    });
  }

  function normalizeTrackProps(eventType, props) {
    var next = props && typeof props === "object" ? Object.assign({}, props) : {};

    if (eventType === "custom_event") {
      var customEventName =
        typeof next.customEventName === "string" ? next.customEventName.trim() : "";

      if (!customEventName) {
        console.warn("[Bantico] custom_event requires customEventName.");
        updateDebugState({
          lastTransportType: "custom_event",
          lastTransportOk: false,
          error: "missing_custom_event_name"
        });
        return null;
      }

      next.customEventName = customEventName;
    }

    return next;
  }

  function buildCommonPayloadBase(eventType, extra) {
    var visitorId = getOrCreateVisitorId();
    var fingerprint = buildFingerprint();
    var currentShortLinkId = getCurrentShortLinkId();

    var freshCampaignIdentity = readCampaignIdentityFromUrl();

    if (freshCampaignIdentity) {
      forceNewSessionOnFreshCampaignClick(freshCampaignIdentity);
    }

    var sessionResult = getOrCreateSession();
    var session = sessionResult.session;
    var utm = parseUtm();
    var referrer = document.referrer || "";
    var source = utm.utm_source || parseReferrerSource(referrer);
    var campaignIdentity = freshCampaignIdentity || getCampaignIdentity();
    var hasCampaignIdentity =
      campaignIdentity && hasRealCampaignIdentity(campaignIdentity);

    if ((!source || source === "direct") && hasCampaignIdentity && campaignIdentity.sourcePlatform) {
      source = campaignIdentity.sourcePlatform;
    }

    var entryAttribution = ensureSessionEntryAttribution(session, referrer, utm);
    var campaignAttribution = ensureSessionCampaignAttribution(
      session,
      hasCampaignIdentity ? campaignIdentity : null
    );

    var linkMeta = hasCampaignIdentity ? parseLinkMeta() : emptyLinkMeta();
    var leadMeta = hasCampaignIdentity ? parseLeadMeta() : emptyLeadMeta();

    var resolvedTargetId = pickFirstNonEmpty(
      leadMeta.targetId,
      leadMeta.leadId,
      campaignIdentity && campaignIdentity.targetId,
      campaignIdentity && campaignIdentity.lastTargetId,
      campaignAttribution && campaignAttribution.targetId,
      campaignAttribution && campaignAttribution.lastTargetId
    );

    var resolvedLeadId = pickFirstNonEmpty(
      leadMeta.leadId,
      campaignIdentity && campaignIdentity.leadId,
      campaignIdentity && campaignIdentity.lastLeadId,
      resolvedTargetId,
      campaignAttribution && campaignAttribution.leadId,
      campaignAttribution && campaignAttribution.lastLeadId
    );

    var resolvedCampaignId = pickFirstNonEmpty(
      campaignIdentity && campaignIdentity.campaignId,
      campaignIdentity && campaignIdentity.trackingCampaignId,
      campaignIdentity && campaignIdentity.currentCampaignId,
      campaignAttribution && campaignAttribution.campaignId,
      campaignAttribution && campaignAttribution.trackingCampaignId,
      campaignAttribution && campaignAttribution.currentCampaignId
    );

    var resolvedLinkSlug = pickFirstNonEmpty(
      linkMeta.link_slug,
      linkMeta.link_id,
      campaignIdentity && campaignIdentity.linkSlug,
      campaignIdentity && campaignIdentity.linkId,
      campaignIdentity && campaignIdentity.trackingLinkId,
      campaignIdentity && campaignIdentity.trackingEntityId,
      campaignAttribution && campaignAttribution.linkSlug,
      campaignAttribution && campaignAttribution.linkId,
      campaignAttribution && campaignAttribution.trackingLinkId,
      campaignAttribution && campaignAttribution.trackingEntityId
    );

    var resolvedShortLinkId = pickFirstNonEmpty(
      currentShortLinkId,
      campaignIdentity && campaignIdentity.shortId,
      campaignIdentity && campaignIdentity.shortLinkId,
      campaignIdentity && campaignIdentity.bntShortId,
      campaignAttribution && campaignAttribution.shortId,
      campaignAttribution && campaignAttribution.shortLinkId,
      campaignAttribution && campaignAttribution.bntShortId
    );

    var resolvedCampaignSlug = pickFirstNonEmpty(
      campaignIdentity && campaignIdentity.campaignSlug,
      campaignAttribution && campaignAttribution.campaignSlug,
      resolvedLinkSlug
    );

    var resolvedCampaignName = pickFirstNonEmpty(
      campaignIdentity && campaignIdentity.campaignName,
      campaignAttribution && campaignAttribution.campaignName
    );

    var resolvedOwnerUid = pickFirstNonEmpty(
      campaignIdentity && campaignIdentity.ownerUid,
      campaignIdentity && campaignIdentity.ownerUidForReads,
      campaignIdentity && campaignIdentity.workspaceId,
      campaignIdentity && campaignIdentity.businessId,
      campaignAttribution && campaignAttribution.ownerUid,
      campaignAttribution && campaignAttribution.ownerUidForReads,
      campaignAttribution && campaignAttribution.workspaceId,
      campaignAttribution && campaignAttribution.businessId,
      CONFIGURED_OWNER_UID
    );

    var resolvedProjectId = pickFirstNonEmpty(
      campaignIdentity && campaignIdentity.projectId,
      campaignIdentity && campaignIdentity.projectIdForReads,
      campaignAttribution && campaignAttribution.projectId,
      campaignAttribution && campaignAttribution.projectIdForReads,
      CONFIGURED_PROJECT_ID
    );

    var resolvedTrackingType = pickFirstNonEmpty(
      campaignIdentity && campaignIdentity.trackingType,
      campaignAttribution && campaignAttribution.trackingType
    );

    var isCampaignVisit = !!(
      hasCampaignIdentity &&
      (
        resolvedCampaignId ||
        resolvedLinkSlug ||
        resolvedShortLinkId ||
        resolvedLeadId ||
        resolvedTargetId ||
        resolvedTrackingType === "targeted_campaign" ||
        resolvedTrackingType === "open_campaign" ||
        resolvedTrackingType === "campaign"
      )
    );

    var trackingMode = isCampaignVisit ? "campaign" : "website";
    var finalTrackingType = resolvedTrackingType || (isCampaignVisit ? "targeted_campaign" : "website");

    if (!isCampaignVisit) {
      resolvedCampaignId = "";
      resolvedCampaignSlug = "";
      resolvedCampaignName = "";
      resolvedLinkSlug = "";
      resolvedLeadId = "";
      resolvedTargetId = "";
      resolvedTrackingType = "";
      finalTrackingType = "website";
    }

    var payloadUtm = {
      utm_source: utm.utm_source || "",
      utm_medium: utm.utm_medium || "",
      utm_campaign: isCampaignVisit ? utm.utm_campaign || "" : "",
      utm_content: isCampaignVisit ? utm.utm_content || "" : "",
      utm_term: utm.utm_term || "",

      websiteUtmSource: utm.utm_source || "",
      websiteUtmMedium: utm.utm_medium || "",
      websiteUtmCampaign: !isCampaignVisit ? utm.utm_campaign || "" : "",
      websiteUtmContent: !isCampaignVisit ? utm.utm_content || "" : "",
      websiteUtmTerm: utm.utm_term || ""
    };

    var payload = Object.assign(
      {
        token: TOKEN,
        projectToken: TOKEN,

        eventType: eventType,
        type: eventType,
        debugBuild: BUILD,

        trackingMode: trackingMode,
        trackingType: finalTrackingType,
        isCampaignVisit: isCampaignVisit,
        isWebsiteVisit: !isCampaignVisit,

        visitorId: visitorId,
        fingerprint: fingerprint,
        sessionId: session.id,
        isNewSession: sessionResult.isNew,

        pageInstanceId: currentPageInstanceId,

        page: window.location.pathname,
        pagePath: getCurrentPath(),
        url: window.location.href,
        pageTitle: getCurrentTitle(),

        referrer: referrer,
        source: source,
        sourcePlatform: source,

        device: getDevice(),
        browser: getBrowser(),
        os: getOS(),
        language: navigator.language || "",
        screenWidth: screen.width,
        screenHeight: screen.height,
        ts: new Date().toISOString(),

        currentLinkId: resolvedLinkSlug || "",
        currentLinkName: isCampaignVisit ? linkMeta.link_name || "" : "",
        currentLinkVariant: isCampaignVisit ? linkMeta.link_variant || utm.utm_medium || "" : "",
        currentLinkUrl: isCampaignVisit ? linkMeta.link_url || "" : "",
        currentLinkSlug: resolvedLinkSlug || "",

        linkId: resolvedLinkSlug || "",
        trackingLinkId: resolvedLinkSlug || "",
        trackingEntityId: resolvedLinkSlug || "",

        shortId: resolvedShortLinkId || "",
        shortLinkId: resolvedShortLinkId || "",
        bntShortId: resolvedShortLinkId || "",
        isShortLinkVisit: !!resolvedShortLinkId,

        currentCampaignId: resolvedCampaignId || "",
        currentCampaignSlug: resolvedCampaignSlug || "",
        currentCampaignName: safeDecodeURIComponent(resolvedCampaignName),

        campaignId: resolvedCampaignId || "",
        trackingCampaignId: resolvedCampaignId || "",
        campaignName: safeDecodeURIComponent(resolvedCampaignName),

        ownerUid: resolvedOwnerUid || "",
        ownerUidForReads: resolvedOwnerUid || "",
        workspaceId: resolvedOwnerUid || "",
        businessId: resolvedOwnerUid || "",

        projectId: resolvedProjectId || "",
        projectIdForReads: resolvedProjectId || "",

        leadId: resolvedLeadId || "",
        targetId: resolvedTargetId || "",
        lastLeadId: resolvedLeadId || "",
        lastTargetId: resolvedTargetId || "",

        entrySource: entryAttribution.entrySource || "direct",
        entryReferrer: entryAttribution.entryReferrer || "",
        landingPath: entryAttribution.landingPath || "",
        landingUrl: entryAttribution.landingUrl || "",
        landingTitle: entryAttribution.landingTitle || "",
        entryLinkType: entryAttribution.entryLinkType || "landing",
        entryLinkId: entryAttribution.entryLinkId || "",
        entryLinkLabel: entryAttribution.entryLinkLabel || "",
        entryLinkUrl: entryAttribution.entryLinkUrl || "",
        entryLinkVariant: entryAttribution.entryLinkVariant || "",
        entryLinkContent: entryAttribution.entryLinkContent || ""
      },
      payloadUtm,
      extra || {}
    );

    if (!isCampaignVisit) {
      payload.trackingMode = "website";
      payload.trackingType = "website";
      payload.isCampaignVisit = false;
      payload.isWebsiteVisit = true;

      payload.currentLinkId = "";
      payload.currentLinkName = "";
      payload.currentLinkVariant = "";
      payload.currentLinkUrl = "";
      payload.currentLinkSlug = "";
      payload.linkId = "";
      payload.trackingLinkId = "";
      payload.trackingEntityId = "";

      payload.currentCampaignId = "";
      payload.currentCampaignSlug = "";
      payload.currentCampaignName = "";
      payload.campaignId = "";
      payload.trackingCampaignId = "";
      payload.campaignName = "";

      payload.leadId = "";
      payload.targetId = "";
      payload.lastLeadId = "";
      payload.lastTargetId = "";

      payload.utm_campaign = "";
      payload.utm_content = "";
    }

    return payload;
  }

  function send(eventType, extra) {
    var cleanEventType = String(eventType || "").trim();
    if (!cleanEventType) return false;

    var normalizedExtra = normalizeTrackProps(cleanEventType, extra || {});
    if (normalizedExtra === null) return false;

    var payload = buildCommonPayloadBase(cleanEventType, normalizedExtra);

    updateDebugState({
      build: BUILD,
      tokenPreview: TOKEN ? TOKEN.slice(0, 6) + "..." : "",
      endpoint: ENDPOINT,
      visitorId: payload.visitorId,
      sessionId: payload.sessionId,
      leadId: payload.leadId || "",
      targetId: payload.targetId || "",
      campaignId: payload.currentCampaignId || payload.campaignId || "",
      trackingLinkId: payload.trackingLinkId || "",
      shortId: payload.shortId || payload.shortLinkId || "",
      isShortLinkVisit: !!payload.isShortLinkVisit,
      ownerUid: payload.ownerUid || "",
      ownerUidForReads: payload.ownerUidForReads || "",
      workspaceId: payload.workspaceId || "",
      businessId: payload.businessId || "",
      projectId: payload.projectId || "",
      projectIdForReads: payload.projectIdForReads || "",
      trackingMode: payload.trackingMode,
      trackingType: payload.trackingType || "",
      isWebsiteVisit: payload.isWebsiteVisit,
      isCampaignVisit: payload.isCampaignVisit,
      page: payload.page || "",
      pagePath: payload.pagePath || "",
      url: payload.url || "",
      device: payload.device || "",
      browser: payload.browser || "",
      os: payload.os || "",
      lastPayload: payload,
      lastTransportType: cleanEventType
    });

    log("[Bantico] sending:", payload);

    fireAndForget(JSON.stringify(payload), {
      preferBeacon:
        cleanEventType === "exit" ||
        cleanEventType === "link_click" ||
        cleanEventType === "click"
    });

    return true;
  }

  function sendWebsitePagesChunk(runId, sitemapUrl, pages, chunkIndex, chunkCount) {
    send("website_pages_sync", {
      pageSyncRunId: runId,
      pageSyncSource: "sitemap",
      sitemapUrl: sitemapUrl || "",
      pageChunkIndex: chunkIndex,
      pageChunkCount: chunkCount,
      websitePages: pages
    });
  }

  function syncWebsitePagesFromSitemapOnce(force) {
    if (!force && !shouldRunWebsitePagesSync()) return;

    resolveSitemapUrls()
      .then(function (sitemapUrls) {
        var seenSitemaps = {};

        return Promise.all(
          sitemapUrls.map(function (url) {
            return collectSitemapUrls(url, seenSitemaps, 0);
          })
        ).then(function (groups) {
          return {
            sitemapUrls: sitemapUrls,
            rawUrls: [].concat.apply([], groups)
          };
        });
      })
      .then(function (result) {
        var rawUrls = result.rawUrls || [];
        var sitemapUrls = result.sitemapUrls || [];
        var pageMap = {};

        for (var i = 0; i < rawUrls.length; i++) {
          var normalized = normalizePageUrl(rawUrls[i]);
          if (!normalized) continue;
          pageMap[normalized.path] = normalized;
        }

        var pages = Object.keys(pageMap)
          .sort()
          .map(function (path) {
            return {
              path: pageMap[path].path,
              url: pageMap[path].url
            };
          });

        markWebsitePagesSyncRan();

        if (!pages.length) {
          log("[Bantico] no sitemap pages found");
          return;
        }

        var runId = "pagesync_" + Date.now() + "_" + generateId().slice(0, 8);
        var chunks = chunkArray(pages, WEBSITE_PAGES_MAX_PER_CHUNK);
        var primarySitemapUrl = sitemapUrls[0] || "";

        for (var c = 0; c < chunks.length; c++) {
          sendWebsitePagesChunk(runId, primarySitemapUrl, chunks[c], c, chunks.length);
        }

        log("[Bantico] synced website pages:", pages.length);
      })
      .catch(function (err) {
        markWebsitePagesSyncRan();
        log("[Bantico] website page sync failed:", err);
      });
  }

  function trackPageview(reason) {
    var identityFromUrl = readCampaignIdentityFromUrl();

    if (identityFromUrl) {
      saveCampaignIdentity(identityFromUrl);
      updateSessionCampaignFromIdentity(identityFromUrl);
    } else {
      bootstrapStickyCampaignIdentity();
    }

    var currentUrl = window.location.href;
    if (currentUrl === lastTrackedUrl) return;

    lastTrackedUrl = currentUrl;
    resetPageLifecycleIds();

    send("pageview", {
      pageInstanceId: currentPageInstanceId,
      navigationReason: reason || "pageview"
    });

    if (identityFromUrl || hasBanticoTrackingParams(new URLSearchParams(window.location.search))) {
      setTimeout(function () {
        cleanTrackingParamsFromUrl();
      }, 80);
    }
  }

  function trackExit(reason, extra) {
    if (!window.location.href) return;
    if (currentExitAttemptCount >= MAX_EXIT_ATTEMPTS_PER_PAGE) return;

    currentExitAttemptCount += 1;

    send(
      "exit",
      Object.assign(
        {
          pageInstanceId: currentPageInstanceId,
          exitEventId: currentExitEventId,
          exitAttempt: currentExitAttemptCount,
          exitReason: reason || "unknown",
          exitLifecycle: reason || "unknown",
          exitPage: window.location.pathname,
          exitPath: getCurrentPath(),
          exitUrl: window.location.href,
          exitTitle: getCurrentTitle(),
          lifecycleSource: reason || "unknown",
          exitAt: new Date().toISOString(),
          documentHidden: typeof document.hidden === "boolean" ? document.hidden : null
        },
        extra || {}
      )
    );
  }

  function getClosestLinkElement(eventTarget) {
    var target = eventTarget;
    if (!target) return null;
    if (target.nodeType === 3) target = target.parentElement;
    if (!target || !target.closest) return null;
    return target.closest("a[href]");
  }

  function getElementText(element) {
    try {
      return String(element.innerText || element.textContent || "")
        .trim()
        .slice(0, 160);
    } catch (_) {
      return "";
    }
  }

  function getElementLabel(element) {
    if (!element) return "";

    try {
      return String(
        element.getAttribute("aria-label") ||
          element.getAttribute("title") ||
          getElementText(element) ||
          element.getAttribute("href") ||
          ""
      )
        .trim()
        .slice(0, 160);
    } catch (_) {
      return "";
    }
  }

  function handleAutomaticLinkClick(domEvent) {
    var link = getClosestLinkElement(domEvent.target);
    if (!link) return;

    var href = link.getAttribute("href") || "";
    if (!href) return;

    var lowerHref = href.toLowerCase();
    if (lowerHref.indexOf("javascript:") === 0) return;
    if (lowerHref.indexOf("mailto:") === 0) return;
    if (lowerHref.indexOf("tel:") === 0) return;
    if (lowerHref.indexOf("#") === 0) return;

    var absoluteUrl = "";
    var parsed = null;

    try {
      parsed = new URL(href, window.location.href);
      absoluteUrl = parsed.toString();
    } catch (_) {
      absoluteUrl = href;
    }

    send("link_click", {
      clickedUrl: absoluteUrl,
      clickedHref: href,
      clickedText: getElementLabel(link),
      clickedPath: parsed ? parsed.pathname + parsed.search : "",
      clickedHostname: parsed ? parsed.hostname : "",
      clickedIsExternal: parsed ? parsed.hostname !== window.location.hostname : false,
      pageInstanceId: currentPageInstanceId
    });
  }

  function handleDeclarativeTrackingClick(domEvent) {
    var element = getClosestTrackingElement(domEvent.target);
    if (!element) return;

    var eventType = element.getAttribute("data-bantico-event") || "";
    eventType = String(eventType || "").trim();
    if (!eventType) return;

    var props = extractTrackingPropsFromElement(element);
    send(eventType, props);
  }

  function handleUrlChanged(reason, previousUrl) {
    if (isCleaningTrackingUrl) return;

    lastObservedUrl = window.location.href;
    trackPageview(reason || "url_change");

    updateDebugState({
      lastNavigationReason: reason || "url_change",
      previousUrl: previousUrl || "",
      currentUrl: window.location.href
    });
  }

  bootstrapStickyCampaignIdentity();

  var heartbeatTimer = setInterval(function () {
    if (!document.hidden) {
      send("heartbeat", {
        pageInstanceId: currentPageInstanceId
      });
    }
  }, HEARTBEAT_INTERVAL_MS);

  lastObservedUrl = window.location.href;

  var routeWatcherTimer = setInterval(function () {
    var nextUrl = window.location.href;

    if (nextUrl !== lastObservedUrl) {
      var previousUrl = lastObservedUrl;
      handleUrlChanged("route_watcher", previousUrl);
    }
  }, 500);

  window.addEventListener("beforeunload", function () {
    trackExit("beforeunload");
    clearInterval(heartbeatTimer);
    clearInterval(routeWatcherTimer);
  });

  window.addEventListener("pagehide", function (event) {
    trackExit("pagehide", {
      pagePersisted: !!(event && event.persisted),
      persisted: !!(event && event.persisted)
    });
    clearInterval(heartbeatTimer);
    clearInterval(routeWatcherTimer);
  });

  window.addEventListener("unload", function () {
    trackExit("unload");
    clearInterval(heartbeatTimer);
    clearInterval(routeWatcherTimer);
  });

  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "hidden") {
      trackExit("visibility_hidden");
    }
  });

  document.addEventListener("click", handleDeclarativeTrackingClick, true);
  document.addEventListener("click", handleAutomaticLinkClick, true);

  var _push = history.pushState;

  history.pushState = function () {
    var previousUrl = window.location.href;

    if (!isCleaningTrackingUrl) {
      trackExit("spa_navigation_start", {
        previousUrl: previousUrl
      });
    }

    var result = _push.apply(history, arguments);

    setTimeout(function () {
      if (!isCleaningTrackingUrl) {
        handleUrlChanged("pushState", previousUrl);
      } else {
        lastObservedUrl = window.location.href;
      }
    }, 0);

    return result;
  };

  var _replace = history.replaceState;

  history.replaceState = function () {
    var previousUrl = window.location.href;
    var result = _replace.apply(history, arguments);

    setTimeout(function () {
      if (!isCleaningTrackingUrl) {
        handleUrlChanged("replaceState", previousUrl);
      } else {
        lastObservedUrl = window.location.href;
      }
    }, 0);

    return result;
  };

  window.addEventListener("popstate", function () {
    var previousUrl = lastObservedUrl;

    setTimeout(function () {
      handleUrlChanged("popstate", previousUrl);
    }, 0);
  });

  window.bantico = {
    track: function (eventType, props) {
      return send(eventType, props || {});
    },
    custom: function (customEventName, props) {
      var nextProps = props && typeof props === "object" ? Object.assign({}, props) : {};
      nextProps.customEventName = customEventName;
      return send("custom_event", nextProps);
    },
    identify: function (traits) {
      return send("identify", traits || {});
    },
    debug: function () {
      return window.__BANTICO_DEBUG__ || null;
    },
    pageview: function () {
      trackPageview("manual_pageview");
    },
    syncWebsitePages: function () {
      syncWebsitePagesFromSitemapOnce(true);
    },
    exit: function (reason) {
      trackExit(reason || "manual");
    },
    getIdentity: function () {
      return loadCampaignIdentityFromPersistence();
    },
    setIdentity: function (identity) {
      return saveCampaignIdentity(identity || {});
    },
    clearIdentity: function () {
      memoryCampaignIdentity = null;
      removePersistedValue(CAMPAIGN_IDENTITY_KEY);

      if (memorySession) {
        memorySession.campaignAttribution = null;
        persistSession(memorySession);
      }

      var existingSession = getExistingSessionNoPersist();
      if (existingSession) {
        existingSession.campaignAttribution = null;
        persistSession(existingSession);
      }
    },
    clearVisitor: function () {
      memoryVisitorId = "";
      memorySession = null;
      removePersistedValue(VISITOR_KEY);
      removePersistedValue(SESSION_KEY);
    },
    clearAll: function () {
      memoryVisitorId = "";
      memorySession = null;
      memoryCampaignIdentity = null;
      removePersistedValue(VISITOR_KEY);
      removePersistedValue(SESSION_KEY);
      removePersistedValue(CAMPAIGN_IDENTITY_KEY);
    }
  };

  updateDebugState({
    build: BUILD,
    tokenPreview: TOKEN ? TOKEN.slice(0, 6) + "..." : "",
    endpoint: ENDPOINT,
    ownerUid: CONFIGURED_OWNER_UID || "",
    ownerUidForReads: CONFIGURED_OWNER_UID || "",
    workspaceId: CONFIGURED_OWNER_UID || "",
    businessId: CONFIGURED_OWNER_UID || "",
    projectId: CONFIGURED_PROJECT_ID || "",
    projectIdForReads: CONFIGURED_PROJECT_ID || "",
    localStorageAvailable: canUseLocalStorage(),
    sessionStorageAvailable: canUseSessionStorage(),
    cookieValuesForCampaignIdentity: getCookieValues(CAMPAIGN_IDENTITY_KEY).length,
    windowNameFallbackAvailable: true,
    os: getOS(),
    device: getDevice(),
    browser: getBrowser(),
    ready: true
  });

  trackPageview("initial_load");

  setTimeout(function () {
    syncWebsitePagesFromSitemapOnce(false);
  }, WEBSITE_PAGES_SYNC_DELAY_MS);
})();