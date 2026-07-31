import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  images: {
    remotePatterns: [
      { protocol: "https", hostname: "cdn.brandfetch.io" },
    ],
  },
  turbopack: {},
};

export default nextConfig;