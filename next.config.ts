import type { NextConfig } from "next";

const backend = process.env.PYTHON_API_URL?.trim();

const desktopBuild = process.env.STK_DESKTOP_BUILD === "1";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  // No framework badge: the app must look like a desktop program.
  devIndicators: false,
  // The master sheet file can be larger than 10 MB. The dev proxy must pass
  // the whole file to the API, so raise its body limit above the 50 MB check.
  experimental: {
    proxyClientMaxBodySize: "60mb",
    // A large master sheet can take longer than the 30 s default to import.
    proxyTimeout: 600000,
  },
  // Local dev runs on 127.0.0.1. Next blocks its own dev scripts (HMR and the
  // client runtime) from that host unless it is listed, which leaves the page
  // as static HTML with no working UI.
  allowedDevOrigins: ["127.0.0.1", "localhost"],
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
