import type { NextConfig } from "next";

// The platform (index.html, admin.html, js/, css/ and the API) is served by server/server.py.
// `npm run dev` starts it together with Next.js (scripts/dev.mjs).
const platform = `http://127.0.0.1:${process.env.AUTOLAXY_PORT || 8000}`;

// On Vercel there is no such server: api/index.py runs the same code, with its data in Supabase (server/cloud.py), and
// public/ holds css, js and assets (scripts/vercel-build.mjs). One rule for every address, so that none matches twice.
const online = [
  { source: "/", destination: "/api/index?ax_path=/" },
  {
    source: "/:ax_path([a-z0-9-]+\\.html|robots\\.txt|ads\\.txt|sitemap\\.xml|news|uploads/[\\w.-]+\\.html|(?:api/(?!index)|auth/|news/|sims/).*)",
    destination: "/api/index?ax_path=/:ax_path",
  },
  // pictures and PDFs: the storage bucket of Supabase (cloud.BUCKET)
  {
    source: "/uploads/:file([\\w-]+\\.(?:png|jpg|gif|webp|pdf))",
    destination: `${(process.env.SUPABASE_URL || "https://missing.invalid").replace(/\/+$/, "")}/storage/v1/object/public/autolaxy-uploads/:file`,
  },
];

const nextConfig: NextConfig = {
  // These addresses show the platform; every other one is a Next.js page from app/.
  // To replace a part of the platform with a Next.js page, remove its line here.
  async rewrites() {
    if (process.env.VERCEL) return { beforeFiles: online, afterFiles: [], fallback: [] };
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
