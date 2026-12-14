import type { MetadataRoute } from "next";

// Keep crawlers off the image optimizer, APIs and redirect routes: uncacheable
// per-URL fan-out that adds to origin transfer.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      // /api/images stays crawlable: post images and og:image are served from it
      disallow: [
        "/api/trpc/",
        "/api/upload",
        "/_next/image",
        "/external-link",
        "/sign-in",
        "/sign-up",
      ],
    },
  };
}
