import { ImageResponse } from "next/og";

const ALLOWED_SIZES = new Set([192, 512]);

export async function GET(
  _req: Request,
  context: { params: Promise<{ size: string }> },
) {
  const { size: raw } = await context.params;
  const parsed = Number.parseInt(raw, 10);
  const dim = ALLOWED_SIZES.has(parsed) ? parsed : 192;
  const radius = Math.round(dim * 0.22);
  const glyphSize = Math.round(dim * 0.56);

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "linear-gradient(160deg, #27272a 0%, #141416 100%)",
          borderRadius: radius,
        }}
      >
        <svg
          width={glyphSize}
          height={glyphSize}
          viewBox="0 0 24 24"
          fill="none"
          stroke="#ffffff"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M5 6.5A2.5 2.5 0 0 1 7.5 4h9A2.5 2.5 0 0 1 19 6.5v7A2.5 2.5 0 0 1 16.5 16H10l-4.5 3.5V16H7.5A2.5 2.5 0 0 1 5 13.5v-7Z" />
          <path d="M9.5 10h5" />
        </svg>
      </div>
    ),
    {
      width: dim,
      height: dim,
      headers: {
        "Cache-Control": "public, max-age=31536000, immutable",
      },
    },
  );
}
