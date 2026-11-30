import { expect, it } from "vitest";
import { financialYear, formatInvoiceNo, invoiceFilename } from "../lib/invoiceNumber";

it("puts the FY boundary at midnight IST on 1 April", () => {
  expect(financialYear(new Date("2027-03-31T18:29:59Z"))).toBe("2627"); // 31 Mar 23:59:59 IST
  expect(financialYear(new Date("2027-03-31T18:30:00Z"))).toBe("2728"); // 1 Apr 00:00 IST
  expect(financialYear(new Date("2026-04-01T00:00:00Z"))).toBe("2627");
  expect(financialYear(new Date("2099-06-01T00:00:00Z"))).toBe("9900");
});

it("formats invoice numbers and filenames", () => {
  expect(formatInvoiceNo("2627", 8)).toBe("INV/2627/00008");
  expect(formatInvoiceNo("2627", 123456)).toBe("INV/2627/123456");
  expect(invoiceFilename("INV/2627/00008")).toBe("INV-2627-00008.pdf");
});
