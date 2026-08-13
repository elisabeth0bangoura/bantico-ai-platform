"use client";

import {
  useEffect,
} from "react";
import mixpanel from "mixpanel-browser";

const MIXPANEL_TOKEN =
  process.env
    .NEXT_PUBLIC_MIXPANEL_TOKEN;

let mixpanelInitialized = false;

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

  mixpanel.init(
    MIXPANEL_TOKEN,
    {
      autocapture: true,
      record_sessions_percent:
        100,
      api_host:
        "https://api-eu.mixpanel.com",
      persistence:
        "localStorage",
    },
  );

  mixpanelInitialized =
    true;

  return true;
}

export function trackMixpanel(
  eventName: string,
  properties?: Record<
    string,
    unknown
  >,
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

  mixpanel.reset();
}

export default function MixpanelAnalytics() {
  useEffect(() => {
    initMixpanel();
  }, []);

  return null;
}
