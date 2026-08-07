"use client";

import { useEffect } from "react";
import mixpanel from "mixpanel-browser";

export default function MixpanelAnalytics() {
  useEffect(() => {
    const token = process.env.NEXT_PUBLIC_MIXPANEL_TOKEN;

    if (!token) {
      console.warn("NEXT_PUBLIC_MIXPANEL_TOKEN is missing");
      return;
    }

    mixpanel.init(token, {
      autocapture: true,
      record_sessions_percent: 100,
      api_host: "https://api-eu.mixpanel.com",
    });
  }, []);

  return null;
}