import type { NextConfig } from "next";

const backend = process.env.PYTHON_API_URL?.trim();

const desktopBuild = process.env.STK_DESKTOP_BUILD === "1";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  // The Electron host runs the bundled Next server, so the desktop build emits
  // a standalone server. Vercel builds are untouched (output stays undefined).
  output: desktopBuild ? "standalone" : undefined,
  // Local development only: proxy /api/* to the FastAPI service.
  // In production Vercel Services routes /api/* via vercel.json instead.
  async rewrites() {
    if (process.env.NODE_ENV === "production" || !backend) return [];
    return [{ source: "/api/:path*", destination: `${backend.replace(/\/$/, "")}/api/:path*` }];
  },
};

export default nextConfig;
