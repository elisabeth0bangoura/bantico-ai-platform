import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  images: {
    remotePatterns: [{ protocol: "https", hostname: "cdn.brandfetch.io" }],
  },
  turbopack: {},
  async rewrites() {
    return [
      { source: "/dashboard", destination: "/admin/dashboard" },
      // Keep these as fallbacks until the real clean URL routes are deployed.
      // Existing App Router filesystem routes take precedence over afterFiles rewrites.
      { source: "/network", destination: "/admin/network" },
{ source: "/account-health", destination: "/admin/account-health" },
  { source: "/billing", destination: "/admin/billing" },
        { source: "/inboxes", destination: "/admin/inboxes" },
      { source: "/requests", destination: "/admin/requests" },
      { source: "/requests/:id", destination: "/admin/requests/:id" },
      { source: "/playbook", destination: "/admin/playbook" },

      { source: "/orders/:path*", destination: "/admin/orders/:path*" },
      { source: "/people/:path*", destination: "/admin/people/:path*" },
      { source: "/conversations/:path*", destination: "/admin/conversations/:path*" },

      { source: "/insights/:path*", destination: "/admin/insights/:path*" },
      { source: "/channels/:path*", destination: "/admin/channels/:path*" },
      { source: "/messages/:path*", destination: "/admin/messages/:path*" },
      { source: "/audiences/:path*", destination: "/admin/audiences/:path*" },
      { source: "/experiments/:path*", destination: "/admin/experiments/:path*" },
      { source: "/contacts/:path*", destination: "/admin/contacts/:path*" },
      { source: "/agents/:path*", destination: "/admin/agents/:path*" },
      { source: "/reports/:path*", destination: "/admin/reports/:path*" },
      { source: "/activity/:path*", destination: "/admin/activity/:path*" },
      { source: "/market-discovery/:path*", destination: "/admin/market-discovery/:path*" },
      { source: "/connections/:path*", destination: "/admin/connections/:path*" },
      { source: "/actions/:path*", destination: "/admin/actions/:path*" },
      { source: "/view-leads/:path*", destination: "/admin/view-leads/:path*" },
    ];
  },
};

export default nextConfig;