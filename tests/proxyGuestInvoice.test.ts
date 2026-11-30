import { NextRequest, type NextFetchEvent } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import proxy from "../proxy";
import { GUEST_ORDER_COOKIE } from "../lib/roles";

/* No Clerk configured: the guest-cookie door is the only one, so it is the one under test. */
beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY", "");
  vi.stubEnv("CLERK_SECRET_KEY", "");
});
afterEach(() => vi.unstubAllEnvs());

const ask = (path: string, cookie = true) =>
  proxy(new NextRequest(`http://localhost${path}`, { headers: cookie ? { cookie: `${GUEST_ORDER_COOKIE}=signed` } : {} }), {} as NextFetchEvent) as Response;

it("lets a guest with the order cookie through to the invoice download", () => {
  expect(ask("/orders/MC-AB12/invoice").headers.get("x-middleware-next")).toBe("1");
  expect(ask("/orders/MC-AB12").headers.get("x-middleware-next")).toBe("1");
});

it("still gates the invoice for someone with no cookie", () => {
  expect(ask("/orders/MC-AB12/invoice", false).status).toBe(503);
});

it("does not open other nested order paths to the cookie", () => {
  expect(ask("/orders/MC-AB12/anything").status).toBe(503);
});
