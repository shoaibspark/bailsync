import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The dev overlay sat on top of the mobile tab bar, hiding the Home tab.
  devIndicators: false,
  experimental: {
    staleTimes: {
      dynamic: 0,
    },
  },
};

export default nextConfig;
