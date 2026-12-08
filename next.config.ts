import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  async rewrites() {
    const backend = process.env.PYTHON_API_URL?.replace(/\/$/, "");
    if (!backend) return [];
    return [
      {
        source: "/api/backend/:path*",
        destination: backend + "/api/:path*",
      },
    ];
  },
};

export default nextConfig;
