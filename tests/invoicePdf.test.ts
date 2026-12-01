import { PDFDocument } from "pdf-lib";
import { expect, it } from "vitest";
import type { InvoiceDoc } from "../lib/invoice";
import { lineCells, renderInvoicePdf, wrapText } from "../lib/invoicePdf";

const doc = (over: Partial<InvoiceDoc> = {}): InvoiceDoc => ({
  seller: { name: "MakeYourCakes (Bhuvi Enterprises)", addressLines: ["Plot No 29, MLR Colony, Ahmedguda", "Telangana 501301"], gstin: "36FZTPP6443R1Z0", fssai: "23624029001006", state: "Telangana (36)" },
  buyer: { name: "Vidya Bhushan", lines: ["1-5-1063/2, Petbasheerabad", "Hyderabad, Telangana - 500060"], phone: "919822200000" },
  invoiceNo: "INV/2627/00008", invoiceDate: "22/07/2026", orderRef: "MC-AB12", paymentId: "pay_123", ratePercent: 5,
  lines: [{ description: "Chocolate Truffle · 1 kg · Eggless", hsn: "1905", qty: 1, taxablePaise: 79900, taxPaise: 3995, totalPaise: 83895 }],
  taxablePaise: 79900, cgstPaise: 1997, sgstPaise: 1998, totalPaise: 83895, amountInWords: "Rupees Eight Hundred Thirty Eight and Ninety Five Paise Only",
  ...over,
});

it("renders a PDF", async () => {
  const bytes = await renderInvoicePdf(doc());
  expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-");
  const pdf = await PDFDocument.load(bytes);
  expect(pdf.getPageCount()).toBe(1);
  expect(pdf.getTitle()).toBe("INV/2627/00008");
});

it("renders deterministically", async () => {
  expect(Buffer.from(await renderInvoicePdf(doc())).equals(Buffer.from(await renderInvoicePdf(doc())))).toBe(true);
});

it("survives unsupported glyphs", async () => {
  await expect(renderInvoicePdf(doc({ buyer: { name: "సాయి 🎂 ₹", lines: ["ఇల్లు ₹"], phone: null } }))).resolves.toBeInstanceOf(Uint8Array);
});

it("paginates", async () => {
  const line = doc().lines[0];
  const pdf = await PDFDocument.load(await renderInvoicePdf(doc({ lines: Array.from({ length: 40 }, () => line) })));
  expect(pdf.getPageCount()).toBeGreaterThanOrEqual(2);
});

it("prints each line's tax amount, not just the rate", () => {
  expect(lineCells({ description: "Cake", hsn: "1905", qty: 1, taxablePaise: 79900, taxPaise: 3995, totalPaise: 83895 }))
    .toEqual({ hsn: "1905", qty: "1", rate: "799.00", taxable: "799.00", tax: "39.95", total: "838.95" });
});

it("hard-breaks a word wider than the column", () => {
  const measure = (s: string) => s.length; // one unit per character
  const lines = wrapText("Happy SuperCalifragilisticExpialidocious cake", 10, measure);
  expect(lines.every((l) => measure(l) <= 10)).toBe(true);
  expect(lines.join("").replaceAll(" ", "")).toBe("HappySuperCalifragilisticExpialidociouscake");
});
