import type { NextConfig } from "next";

const backend = process.env.PYTHON_API_URL?.trim();

const nextConfig: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  // Local development only: proxy /api/* to the FastAPI service.
  // In production Vercel Services routes /api/* via vercel.json instead.
  async rewrites() {
    if (process.env.NODE_ENV === "production" || !backend) return [];
    return [{ source: "/api/:path*", destination: `${backend.replace(/\/$/, "")}/api/:path*` }];
  },
};

export default nextConfig;
