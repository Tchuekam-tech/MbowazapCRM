import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

let mockUser: { id: string } | null = null;
let refreshedCookies: Array<{
  name: string;
  value: string;
  options: Record<string, unknown>;
}> = [];

vi.mock("@supabase/ssr", () => ({
  createServerClient: (
    _url: string,
    _key: string,
    opts: {
      cookies: { setAll: (c: typeof refreshedCookies) => void };
    },
  ) => ({
    auth: {
      getUser: async () => {
        if (refreshedCookies.length) opts.cookies.setAll(refreshedCookies);
        return { data: { user: mockUser } };
      },
    },
  }),
}));

const { proxy } = await import("./proxy");

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://test.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
  mockUser = null;
  refreshedCookies = [];
});

afterEach(() => vi.clearAllMocks());

const ROTATED = {
  name: "sb-test-auth-token",
  value: "rotated-refresh-token",
  options: { path: "/", httpOnly: true },
};

describe("proxy — refreshed auth cookies survive redirects", () => {
  it("carries the rotated token when redirecting a signed-in user off /login", async () => {
    mockUser = { id: "user-1" };
    refreshedCookies = [ROTATED];

    const res = await proxy(
      new NextRequest("https://app.test/login"),
    );

    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toContain("/dashboard");
    expect(res.cookies.get(ROTATED.name)?.value).toBe(ROTATED.value);
  });

  it("carries the rotated token when redirecting an unauth user to /login", async () => {
    mockUser = null;
    refreshedCookies = [{ ...ROTATED, value: "cleared" }];

    const res = await proxy(
      new NextRequest("https://app.test/dashboard"),
    );

    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toContain("/login");
    expect(res.cookies.get(ROTATED.name)?.value).toBe("cleared");
  });

  it("redirects a signed-in user with an invite token to /join/<token>", async () => {
    mockUser = { id: "user-1" };
    refreshedCookies = [ROTATED];

    const res = await proxy(
      new NextRequest("https://app.test/login?invite=abc123"),
    );

    expect(res.headers.get("location")).toContain("/join/abc123");
    expect(res.cookies.get(ROTATED.name)?.value).toBe(ROTATED.value);
  });

  it("passes through (no redirect) for a signed-in user on a protected page", async () => {
    mockUser = { id: "user-1" };
    refreshedCookies = [ROTATED];

    const res = await proxy(
      new NextRequest("https://app.test/dashboard"),
    );

    expect(res.headers.get("location")).toBeNull();
    expect(res.cookies.get(ROTATED.name)?.value).toBe(ROTATED.value);
  });

  it("redirects unauthenticated visitors on /flows, /agents, /marketing, /videos, and /notifications to /login", async () => {
    mockUser = null;
    for (const path of ["/flows", "/agents", "/marketing", "/videos", "/notifications"]) {
      const res = await proxy(new NextRequest(`https://app.test${path}`));
      expect(res.status).toBe(307);
      expect(res.headers.get("location")).toContain("/login");
    }
  });

  it("bypasses proxy session check for /api/health, /go/*, cron, legal/SEO routes, and /api/mbowazap/*", async () => {
    mockUser = null;
    for (const path of [
      "/api/health",
      "/api/mbowazap/events",
      "/api/mbowazap/media",
      "/api/mbowazap/media/123",
      "/go/flash-offer",
      "/api/cron/tick",
      "/api/marketing/sequences/cron",
      "/api/whatsapp/broadcast/cron",
      "/privacy",
      "/terms",
      "/data-deletion",
      "/robots.txt",
      "/sitemap.xml",
    ]) {
      const res = await proxy(new NextRequest(`https://app.test${path}`));
      expect(res.status).toBe(200);
      expect(res.headers.get("location")).toBeNull();
    }
  });

  it("returns 401 for unauthenticated user-facing /api/mbowazap/* control routes", async () => {
    mockUser = null;
    for (const path of [
      "/api/mbowazap/status",
      "/api/mbowazap/pair",
      "/api/mbowazap/disconnect",
    ]) {
      const res = await proxy(new NextRequest(`https://app.test${path}`));
      expect(res.status).toBe(401);
    }
  });

  it("sets private, no-store Cache-Control on redirects and protected routes", async () => {
    mockUser = null;
    const redir = await proxy(new NextRequest("https://app.test/dashboard"));
    expect(redir.headers.get("cache-control")).toBe("private, no-store");

    mockUser = { id: "user-1" };
    const authed = await proxy(new NextRequest("https://app.test/dashboard"));
    expect(authed.headers.get("cache-control")).toBe("private, no-store");
  });
});
