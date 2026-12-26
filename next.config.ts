import type { NextConfig } from "next";

// The platform (index.html, admin.html, js/, css/ and the API) is served by server/server.py.
// `npm run dev` starts it together with Next.js (scripts/dev.mjs).
const platform = `http://127.0.0.1:${process.env.AUTOLAXY_PORT || 8000}`;

const nextConfig: NextConfig = {
  // These addresses show the platform; every other one is a Next.js page from app/.
  // To replace a part of the platform with a Next.js page, remove its line here.
  async rewrites() {
    return {
      beforeFiles: [
        { source: "/", destination: `${platform}/` },
        { source: "/:page([a-z0-9-]+\\.html)", destination: `${platform}/:page` },
        { source: "/:dir(css|js|assets|uploads|api|auth|news|sims)/:path*", destination: `${platform}/:dir/:path*` },
        // news articles (/news/<id>) and what search engines read
        { source: "/:file(robots\\.txt|ads\\.txt|sitemap\\.xml)", destination: `${platform}/:file` },
      ],
      afterFiles: [],
      fallback: [],
    };
  },
  experimental: {
    agentFeedback: true,
    // Also the limit for what is passed on to the platform (default 10 MB): lesson PDFs can be 25 MB.
    proxyClientMaxBodySize: "30mb",
  },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
