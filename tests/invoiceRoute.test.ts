import { beforeEach, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const readGuestOrderRefs = vi.hoisted(() => vi.fn(async (): Promise<string[]> => []));
const getViewer = vi.hoisted(() => vi.fn(async (): Promise<unknown> => null));
const loadInvoicePdf = vi.hoisted(() => vi.fn());
vi.mock("../lib/guestOrders", () => ({ readGuestOrderRefs }));
vi.mock("../lib/auth", () => ({ getViewer }));
vi.mock("../lib/invoiceLoad", () => ({ loadInvoicePdf }));
import { GET } from "../app/orders/[ref]/invoice/route";

const call = (ref = "MC-AB12") => GET(new Request(`http://x/orders/${ref}/invoice`), { params: Promise.resolve({ ref }) });

beforeEach(() => {
  readGuestOrderRefs.mockReset().mockResolvedValue([]);
  getViewer.mockReset().mockResolvedValue(null);
  loadInvoicePdf.mockReset().mockResolvedValue({ filename: "INV-2627-00008.pdf", bytes: Uint8Array.of(37, 80, 68, 70) });
});

it("serves a guest the invoice for an order in their cookie", async () => {
  readGuestOrderRefs.mockResolvedValue(["MC-AB12", "MC-ZZ99"]);
  const res = await call();
  expect(res.status).toBe(200);
  expect(loadInvoicePdf).toHaveBeenCalledWith({ ref: "MC-AB12" }, { guestRefs: ["MC-AB12", "MC-ZZ99"] });
  expect(res.headers.get("content-type")).toBe("application/pdf");
  expect(res.headers.get("content-disposition")).toBe('attachment; filename="INV-2627-00008.pdf"');
  expect(res.headers.get("cache-control")).toBe("private, no-store");
  expect(new Uint8Array(await res.arrayBuffer())).toEqual(Uint8Array.of(37, 80, 68, 70));
});

it("404s a guest whose cookie holds a different order, reading nothing", async () => {
  readGuestOrderRefs.mockResolvedValue(["MC-ZZ99"]);
  const res = await call();
  expect(res.status).toBe(404);
  expect(loadInvoicePdf).not.toHaveBeenCalled();
});

it("scopes a signed-in customer to their own orders", async () => {
  getViewer.mockResolvedValue({ userId: "u1", profile: { id: "u1", role: "CUSTOMER" } });
  await call();
  expect(loadInvoicePdf).toHaveBeenCalledWith({ ref: "MC-AB12" }, { userId: "u1" });
});

it("lets an admin read any order", async () => {
  getViewer.mockResolvedValue({ userId: "a1", profile: { id: "a1", role: "ADMIN" } });
  await call();
  expect(loadInvoicePdf).toHaveBeenCalledWith({ ref: "MC-AB12" }, "admin");
});

it("404s when there is no invoice", async () => {
  getViewer.mockResolvedValue({ userId: "u1", profile: { id: "u1", role: "CUSTOMER" } });
  loadInvoicePdf.mockResolvedValue(null);
  expect((await call()).status).toBe(404);
});
