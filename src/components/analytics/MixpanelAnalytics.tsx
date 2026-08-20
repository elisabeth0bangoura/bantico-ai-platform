"use client";

import {
  useEffect,
} from "react";
import mixpanel from "mixpanel-browser";

const MIXPANEL_TOKEN =
  process.env
    .NEXT_PUBLIC_MIXPANEL_TOKEN;

let mixpanelInitialized = false;

function isBanticoDomain() {
  if (
    typeof window ===
    "undefined"
  ) {
    return false;
  }

  const hostname =
    window.location.hostname;

  return (
    hostname ===
      "bantico.com" ||
    hostname.endsWith(
      ".bantico.com",
    )
  );
}

export function initMixpanel() {
  if (mixpanelInitialized) {
    return true;
  }

  if (
    typeof window ===
    "undefined"
  ) {
    return false;
  }

  if (!MIXPANEL_TOKEN) {
    if (
      process.env.NODE_ENV ===
      "development"
    ) {
      console.warn(
        "NEXT_PUBLIC_MIXPANEL_TOKEN is missing",
      );
    }

    return false;
  }

  const banticoDomain =
    isBanticoDomain();

  mixpanel.init(
    MIXPANEL_TOKEN,
    {
      autocapture: true,

      record_sessions_percent:
        100,

      api_host:
        "https://api-eu.mixpanel.com",

      /*
       * Use cookies instead of localStorage so the same
       * anonymous Mixpanel identity can travel between:
       *
       * bantico.com
       * app.bantico.com
       *
       * On localhost we intentionally omit cookie_domain.
       */
      persistence:
        "cookie",

      ...(banticoDomain
        ? {
            cookie_domain:
              ".bantico.com",
          }
        : {}),
    },
  );

  mixpanelInitialized =
    true;

  return true;
}

export function trackMixpanel(
  eventName: string,
  properties: Record<
    string,
    unknown
  > = {},
) {
  if (
    !eventName ||
    !initMixpanel()
  ) {
    return;
  }

  mixpanel.track(
    eventName,
    properties,
  );
}

export function identifyMixpanelUser(
  userId: string,
) {
  if (
    !userId ||
    !initMixpanel()
  ) {
    return;
  }

  /*
   * After Firebase authentication, identify the real
   * Bantico user. Mixpanel can then associate the
   * anonymous pre-signup activity with this user.
   */
  mixpanel.identify(
    userId,
  );
}

export function setMixpanelPeople(
  properties: Record<
    string,
    unknown
  >,
) {
  if (!initMixpanel()) {
    return;
  }

  mixpanel.people.set(
    properties,
  );
}

export function resetMixpanel() {
  if (!initMixpanel()) {
    return;
  }

  /*
   * Call on logout so the next person using the browser
   * receives a fresh anonymous identity.
   */
  mixpanel.reset();
}

export default function MixpanelAnalytics() {
  useEffect(() => {
    initMixpanel();
  }, []);

  return null;
}