import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "MboWazap CRM — Autonomous WhatsApp Growth OS",
    short_name: "MboWazap",
    description:
      "24/7 Autonomous Jarvis AI Employee, WhatsApp CRM Inbox, Marketing Growth OS & Omnichannel Analytics.",
    start_url: "/dashboard",
    display: "standalone",
    orientation: "portrait",
    background_color: "#f5f5f7",
    theme_color: "#f5f5f7",
    icons: [
      {
        src: "/pwa-icon/192?v=2",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/pwa-icon/512?v=2",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
