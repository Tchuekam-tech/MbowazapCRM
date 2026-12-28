import type { MetadataRoute } from "next";

function getSiteUrl(): string {
  const raw = (process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000").trim();
  return raw.replace(/\/+$/, "");
}

export default function robots(): MetadataRoute.Robots {
  const siteUrl = getSiteUrl();
  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/login", "/signup", "/privacy", "/terms", "/data-deletion"],
        disallow: [
          "/dashboard",
          "/inbox",
          "/contacts",
          "/pipelines",
          "/broadcasts",
          "/marketing",
          "/videos",
          "/jarvis",
          "/automations",
          "/flows",
          "/agents",
          "/settings",
          "/notifications",
          "/join",
          "/api/",
        ],
      },
    ],
    sitemap: `${siteUrl}/sitemap.xml`,
  };
}
