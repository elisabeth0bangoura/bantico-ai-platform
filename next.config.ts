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
      // Agents, Reports and Activity now have real app/(platform) routes.
      // Do not rewrite these URLs: they must retain their own route identity
      // during client-side navigation.
      { source: "/market-discovery/:path*", destination: "/admin/market-discovery/:path*" },
      { source: "/connections/:path*", destination: "/admin/connections/:path*" },
      { source: "/actions/:path*", destination: "/admin/actions/:path*" },
      { source: "/view-leads/:path*", destination: "/admin/view-leads/:path*" },
    ];
  },
};

export default nextConfig;
