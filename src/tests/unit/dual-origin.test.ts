import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getCurrentUserRecord: vi.fn(),
  findUniqueUser: vi.fn(),
  env: {
    APP_URL: "https://primary.example.test",
    APP_ALTERNATE_ORIGIN: "https://alternate.example.test",
    AUTH_SECRET: "test-secret-0123456789abcdef0123456789abcdef",
    NODE_ENV: "production",
  } as {
    APP_URL: string;
    APP_ALTERNATE_ORIGIN?: string;
    AUTH_SECRET: string;
    NODE_ENV: string;
  },
}));

vi.mock("@/lib/env", () => ({
  getEnv: () => mocks.env,
}));

vi.mock("@/lib/server/current-user", () => ({
  getCurrentUserRecord: mocks.getCurrentUserRecord,
}));

vi.mock("@/lib/db", () => ({
  db: {
    user: {
      findUnique: mocks.findUniqueUser,
    },
  },
}));

import {
  canonicalizeManagedImageUrl,
  getAllowedAppOrigins,
  getOtherAppOrigin,
  normalizeSafeReturnPath,
  projectManagedImageUrl,
  resolveAppOriginFromHeaders,
} from "@/lib/app-origins";
import {
  clearConsumedHandoffTokensForTests,
  createHandoffToken,
  verifyAndConsumeHandoffToken,
} from "@/lib/auth/handoff-token";
import {
  managedImageOptimizerRewrite,
  managedImagePublicToken,
} from "@/lib/storage/image-optimizer";
import { POST as domainSwitchPost } from "@/app/api/auth/domain-switch/route";
import { GET as handoffGet, HEAD as handoffHead } from "@/app/api/auth/handoff/route";

const TOKEN = "a".repeat(64);
const ENV = {
  APP_URL: "https://primary.example.test",
  APP_ALTERNATE_ORIGIN: "https://alternate.example.test",
};

beforeEach(() => {
  clearConsumedHandoffTokensForTests();
  mocks.getCurrentUserRecord.mockReset();
  mocks.findUniqueUser.mockReset();
  mocks.env.APP_URL = "https://primary.example.test";
  mocks.env.APP_ALTERNATE_ORIGIN = "https://alternate.example.test";
});

describe("dual-origin helpers", () => {
  it("resolves primary and alternate origins strictly from Host header and ignores spoofed X-Forwarded-Host", () => {
    expect(getAllowedAppOrigins(ENV)).toEqual([
      "https://primary.example.test",
      "https://alternate.example.test",
    ]);

    expect(
      resolveAppOriginFromHeaders(new Headers({ host: "alternate.example.test" }), ENV),
    ).toBe("https://alternate.example.test");
    expect(
      resolveAppOriginFromHeaders(new Headers({ host: "ALTERNATE.EXAMPLE.TEST:443" }), ENV),
    ).toBe("https://alternate.example.test");
    // Client-spoofed X-Forwarded-Host must NOT override primary Host.
    expect(
      resolveAppOriginFromHeaders(
        new Headers({
          host: "primary.example.test",
          "x-forwarded-host": "alternate.example.test",
        }),
        ENV,
      ),
    ).toBe("https://primary.example.test");
    expect(
      resolveAppOriginFromHeaders(new Headers({ host: "evil.example.com" }), ENV),
    ).toBe("https://primary.example.test");
  });

  it("canonicalizes alternate-origin URLs for worker persistence while preserving primary-origin variants", () => {
    const altUrl = `https://alternate.example.test/media/images/${TOKEN}`;
    const primaryUrl = `https://primary.example.test/media/images/${TOKEN}`;
    const primaryVariant = `https://PRIMARY.EXAMPLE.TEST:443/media/images/${TOKEN}`;
    const foreignUrl = `https://evil.example/media/images/${TOKEN}`;

    expect(canonicalizeManagedImageUrl(altUrl, ENV)).toBe(primaryUrl);
    expect(canonicalizeManagedImageUrl(primaryVariant, ENV)).toBe(primaryVariant);
    expect(canonicalizeManagedImageUrl(foreignUrl, ENV)).toBe(foreignUrl);
    expect(projectManagedImageUrl(primaryUrl, "https://alternate.example.test", ENV)).toBe(altUrl);
    expect(projectManagedImageUrl(foreignUrl, "https://alternate.example.test", ENV)).toBe(foreignUrl);
  });

  it("matches managed image tokens and rewrites optimizer paths for both origins", () => {
    const origins = getAllowedAppOrigins(ENV);
    const altUrl = `https://alternate.example.test/media/images/${TOKEN}`;
    expect(managedImagePublicToken(altUrl, origins)).toBe(TOKEN);
    expect(
      managedImagePublicToken(`https://evil.example/media/images/${TOKEN}`, origins),
    ).toBeNull();

    const rewritten = managedImageOptimizerRewrite(
      `https://alternate.example.test/_next/image?url=${encodeURIComponent(altUrl)}&w=640&q=75`,
      origins,
    );
    expect(rewritten?.searchParams.get("url")).toBe(`/media/images/${TOKEN}`);
  });

  it("blocks open redirects in returnTo", () => {
    expect(normalizeSafeReturnPath("/create?tab=history#top")).toBe("/create?tab=history#top");
    expect(normalizeSafeReturnPath("//evil.com/phish")).toBe("/");
    expect(normalizeSafeReturnPath("/\\evil.com")).toBe("/");
    expect(normalizeSafeReturnPath("https://evil.com/x")).toBe("/");
    expect(getOtherAppOrigin("https://primary.example.test", ENV)).toBe("https://alternate.example.test");
    expect(getOtherAppOrigin("https://alternate.example.test", ENV)).toBe("https://primary.example.test");
  });
});

describe("cross-domain SSO handoff", () => {
  it("enforces single-use, targetOrigin binding, and expiration on handoff tokens", () => {
    const now = 1_700_000_000_000;
    const token = createHandoffToken(
      {
        userId: "user_1",
        targetOrigin: "https://alternate.example.test",
        returnTo: "/create?from=home",
      },
      mocks.env.AUTH_SECRET,
      now,
    );

    // Wrong target origin must fail without consuming.
    expect(
      verifyAndConsumeHandoffToken(token, "https://primary.example.test", mocks.env.AUTH_SECRET, now + 1000),
    ).toBeNull();

    // Correct target origin succeeds once.
    expect(
      verifyAndConsumeHandoffToken(token, "https://alternate.example.test", mocks.env.AUTH_SECRET, now + 1000),
    ).toEqual({ userId: "user_1", returnTo: "/create?from=home" });

    // Replay must fail.
    expect(
      verifyAndConsumeHandoffToken(token, "https://alternate.example.test", mocks.env.AUTH_SECRET, now + 2000),
    ).toBeNull();

    // Expired token must fail.
    const expired = createHandoffToken(
      { userId: "user_1", targetOrigin: "https://alternate.example.test", returnTo: "/" },
      mocks.env.AUTH_SECRET,
      now,
    );
    expect(
      verifyAndConsumeHandoffToken(expired, "https://alternate.example.test", mocks.env.AUTH_SECRET, now + 31_000),
    ).toBeNull();
  });

  it("issues handoff redirect for signed-in users and sets cookie on target domain", async () => {
    mocks.getCurrentUserRecord.mockResolvedValue({
      id: "user_42",
      role: "USER",
      bannedAt: null,
    });

    const switchRes = await domainSwitchPost(
      new Request("https://primary.example.test/api/auth/domain-switch", {
        method: "POST",
        headers: {
          host: "primary.example.test",
          "content-type": "application/json",
        },
        body: JSON.stringify({ returnTo: "/works" }),
      }),
    );
    expect(switchRes.status).toBe(200);
    const payload = (await switchRes.json()) as { authenticated: boolean; url: string };
    expect(payload.authenticated).toBe(true);
    expect(payload.url.startsWith("https://alternate.example.test/api/auth/handoff?token=")).toBe(true);

    mocks.findUniqueUser.mockResolvedValue({
      id: "user_42",
      role: "USER",
      bannedAt: null,
    });
    const handoffRes = await handoffGet(
      new Request(payload.url, { headers: { host: "alternate.example.test" } }),
    );
    expect(handoffRes.status).toBe(302);
    expect(handoffRes.headers.get("location")).toBe("https://alternate.example.test/works");
    expect(handoffRes.headers.get("set-cookie")).toContain("narra_session=");
  });

  it("refuses to mint a session cookie for a banned user during handoff", async () => {
    const token = createHandoffToken(
      { userId: "user_banned", targetOrigin: "https://alternate.example.test", returnTo: "/create" },
      mocks.env.AUTH_SECRET,
    );
    mocks.findUniqueUser.mockResolvedValue({
      id: "user_banned",
      role: "USER",
      bannedAt: new Date("2026-11-27T00:00:00Z"),
    });

    const res = await handoffGet(
      new Request(`https://alternate.example.test/api/auth/handoff?token=${encodeURIComponent(token)}`, {
        headers: { host: "alternate.example.test" },
      }),
    );
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("https://alternate.example.test/login");
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("blocks HEAD, prefetch, and non-navigate requests on handoff without burning the single-use token", async () => {
    const token = createHandoffToken(
      { userId: "user_nav", targetOrigin: "https://alternate.example.test", returnTo: "/create" },
      mocks.env.AUTH_SECRET,
    );
    const url = `https://alternate.example.test/api/auth/handoff?token=${encodeURIComponent(token)}`;

    const headRes = await handoffHead();
    expect(headRes.status).toBe(405);

    const prefetchRes = await handoffGet(
      new Request(url, {
        headers: { host: "alternate.example.test", "sec-purpose": "prefetch" },
      }),
    );
    expect(prefetchRes.status).toBe(400);

    const imgCsrfRes = await handoffGet(
      new Request(url, {
        headers: {
          host: "alternate.example.test",
          "sec-fetch-mode": "no-cors",
          "sec-fetch-dest": "image",
        },
      }),
    );
    expect(imgCsrfRes.status).toBe(403);

    // Token must still be unconsumed for a real document navigation.
    mocks.findUniqueUser.mockResolvedValue({
      id: "user_nav",
      role: "USER",
      bannedAt: null,
    });
    const navRes = await handoffGet(
      new Request(url, {
        headers: {
          host: "alternate.example.test",
          "sec-fetch-mode": "navigate",
          "sec-fetch-dest": "document",
        },
      }),
    );
    expect(navRes.status).toBe(302);
    expect(navRes.headers.get("location")).toBe("https://alternate.example.test/create");
    expect(navRes.headers.get("set-cookie")).toContain("narra_session=");
  });

  it("redirects guest users directly without issuing a handoff token", async () => {
    mocks.getCurrentUserRecord.mockResolvedValue(null);
    const res = await domainSwitchPost(
      new Request("https://alternate.example.test/api/auth/domain-switch", {
        method: "POST",
        headers: {
          host: "alternate.example.test",
          "content-type": "application/json",
        },
        body: JSON.stringify({ returnTo: "/prompts" }),
      }),
    );
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      authenticated: false,
      targetHost: "primary.example.test",
      url: "https://primary.example.test/prompts",
    });
  });
});
