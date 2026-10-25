import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  images: {
    remotePatterns: [
      { protocol: "https", hostname: "cdn.brandfetch.io" },
    ],
  },
  turbopack: {},
  async rewrites() {
  return [
    { source: "/dashboard", destination: "/admin/dashboard" },
    { source: "/agents/:path*", destination: "/admin/agents/:path*" },
    { source: "/reports/:path*", destination: "/admin/reports/:path*" },
    { source: "/market-discovery/:path*", destination: "/admin/market-discovery/:path*" },
    { source: "/connections/:path*", destination: "/admin/connections/:path*" },
    { source: "/actions/:path*", destination: "/admin/actions/:path*" },
    { source: "/activity/:path*", destination: "/admin/activity/:path*" },
    { source: "/view-leads/:path*", destination: "/admin/view-leads/:path*" },
  ];
},
};

export default nextConfig;
