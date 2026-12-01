import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";
import { formatRs, type InvoiceDoc, type InvoiceLine } from "./invoice";

/**
 * The invoice as an A4 PDF, drawn with pdf-lib's built-in Helvetica so it
 * needs no font files, no filesystem and no browser. Deterministic: the same
 * document renders to the same bytes, so an email retried after a lost
 * response attaches the identical file.
 *
 * Helvetica only covers WinAnsi (Latin-1 plus a few). Anything else — a Telugu
 * name, an emoji, the rupee sign — is drawn as "?" rather than failing the
 * invoice; amounts are written "Rs." for the same reason.
 */

const W = 595.28, H = 841.89, M = 50, RIGHT = W - M;
const INK = rgb(0.1, 0.1, 0.1), GREY = rgb(0.42, 0.42, 0.42), RULE = rgb(0.82, 0.82, 0.82);
const FIXED_DATE = (ddmmyyyy: string) => {
  const [d, m, y] = ddmmyyyy.split("/").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};

// Columns: [left x, right x]; text is left-aligned in the first two, numbers right-aligned in the rest.
// Total is sized for "1,00,000.00"; GST (the line's tax, CGST+SGST at the rate in the totals) for "10,000.00".
const COL = { desc: [M, 228], hsn: [236, 285], qty: [290, 310], rate: [315, 370], taxable: [375, 430], tax: [435, 478], total: [490, RIGHT] } as const;

const amount = (paise: number) => formatRs(paise).slice(4);

/** The numeric cells of one item row, as printed. */
export function lineCells(line: InvoiceLine) {
  return {
    hsn: line.hsn,
    qty: String(line.qty),
    rate: amount(line.taxablePaise / line.qty),
    taxable: amount(line.taxablePaise),
    tax: amount(line.taxPaise),
    total: amount(line.totalPaise),
  };
}

/** Word-wraps to `width`, hard-breaking any single word wider than the column. */
export function wrapText(s: string, width: number, measure: (t: string) => number): string[] {
  const out: string[] = [];
  let line = "";
  for (let word of s.split(/\s+/).filter(Boolean)) {
    while (measure(word) > width) {
      if (line) { out.push(line); line = ""; }
      let n = word.length - 1;
      while (n > 1 && measure(word.slice(0, n)) > width) n--;
      out.push(word.slice(0, n));
      word = word.slice(n);
    }
    const next = line ? `${line} ${word}` : word;
    if (measure(next) <= width) line = next;
    else { out.push(line); line = word; }
  }
  return line || !out.length ? [...out, line] : out;
}

export async function renderInvoicePdf(doc: InvoiceDoc): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const date = FIXED_DATE(doc.invoiceDate);
  pdf.setTitle(doc.invoiceNo);
  pdf.setAuthor(doc.seller.name);
  pdf.setCreator("MakeYourCakes");
  pdf.setProducer("MakeYourCakes");
  pdf.setCreationDate(date);
  pdf.setModificationDate(date);

  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);

  let page = pdf.addPage([W, H]);
  let y = H - M - 10;

  const safe = (font: PDFFont, s: string) =>
    Array.from(s).map((ch) => { try { font.encodeText(ch); return ch; } catch { return "?"; } }).join("");
  const text = (s: string, x: number, at: number, size = 9, font = regular, color = INK) =>
    page.drawText(safe(font, s), { x, y: at, size, font, color });
  const right = (s: string, x: number, at: number, size = 9, font = regular, color = INK) => {
    const t = safe(font, s);
    page.drawText(t, { x: x - font.widthOfTextAtSize(t, size), y: at, size, font, color });
  };
  const rule = (at: number) => page.drawLine({ start: { x: M, y: at }, end: { x: RIGHT, y: at }, thickness: 0.6, color: RULE });
  const wrap = (s: string, width: number, size: number, font = regular): string[] =>
    wrapText(safe(font, s), width, (t) => font.widthOfTextAtSize(t, size));

  // Seller.
  text("TAX INVOICE", M, y, 22, bold); y -= 32;
  text(doc.seller.name, M, y, 13, bold); y -= 15;
  for (const l of doc.seller.addressLines) { text(l, M, y, 9, regular, GREY); y -= 12; }
  text(`GSTIN: ${doc.seller.gstin}`, M, y, 9, bold); y -= 12;
  if (doc.seller.fssai) { text(`FSSAI: ${doc.seller.fssai}`, M, y, 9, bold); y -= 12; }
  text(`State: ${doc.seller.state}`, M, y, 9, regular, GREY); y -= 20;
  rule(y); y -= 22;

  // Invoice facts, left; buyer, right.
  const meta: [string, string][] = [
    ["Invoice No:", doc.invoiceNo], ["Invoice Date:", doc.invoiceDate], ["Order ID:", doc.orderRef],
    ...(doc.paymentId ? [["Payment ID:", doc.paymentId] as [string, string]] : []),
  ];
  let left = y;
  for (const [k, v] of meta) { text(k, M, left, 9, bold); text(v, M + 90, left, 9); left -= 14; }
  let billTo = y;
  const BX = 330;
  text("Bill To:", BX, billTo, 9, bold); billTo -= 14;
  for (const l of [doc.buyer.name, ...doc.buyer.lines, ...(doc.buyer.phone ? [`Phone: ${doc.buyer.phone}`] : [])]) {
    for (const w of wrap(l, RIGHT - BX, 9)) { text(w, BX, billTo, 9); billTo -= 13; }
  }
  y = Math.min(left, billTo) - 24;

  // Items.
  const header = () => {
    rule(y + 12);
    text("Description", COL.desc[0], y, 9, bold);
    text("HSN/SAC", COL.hsn[0], y, 9, bold);
    right("Qty", COL.qty[1], y, 9, bold);
    right("Rate", COL.rate[1], y, 9, bold);
    right("Taxable", COL.taxable[1], y, 9, bold);
    right("GST", COL.tax[1], y, 9, bold);
    right("Total", COL.total[1], y, 9, bold);
    y -= 8; rule(y); y -= 14;
  };
  header();
  const half = `${doc.ratePercent / 2}%`;
  for (const line of doc.lines) {
    const desc = wrap(line.description, COL.desc[1] - COL.desc[0], 9);
    if (y - desc.length * 12 < 120) { page = pdf.addPage([W, H]); y = H - M - 10; header(); }
    const cell = lineCells(line);
    text(cell.hsn, COL.hsn[0], y);
    right(cell.qty, COL.qty[1], y);
    right(cell.rate, COL.rate[1], y);
    right(cell.taxable, COL.taxable[1], y);
    right(cell.tax, COL.tax[1], y);
    right(cell.total, COL.total[1], y);
    for (const d of desc) { text(d, COL.desc[0], y); y -= 12; }
    y -= 6;
  }
  rule(y + 4);
  if (y < 200) { page = pdf.addPage([W, H]); y = H - M - 10; }
  y -= 18;

  // Totals.
  const LX = 360;
  const totals: [string, number][] = [
    ["Subtotal (Taxable Value):", doc.taxablePaise],
    [`CGST @ ${half}:`, doc.cgstPaise],
    [`SGST @ ${half}:`, doc.sgstPaise],
  ];
  totals.forEach(([k, v], i) => { text(k, LX, y, 9, i === 0 ? bold : regular); right(formatRs(v), RIGHT, y); y -= 14; });
  y -= 4;
  text("Grand Total:", LX, y, 13, bold); right(formatRs(doc.totalPaise), RIGHT, y, 13, bold); y -= 34;

  for (const w of wrap(`Amount in words: ${doc.amountInWords}`, RIGHT - M, 9)) { text(w, M, y, 9, regular, GREY); y -= 12; }
  y -= 22;
  text("Authorized Signatory (digitally generated - no physical signature required)", M, y, 8, regular, GREY); y -= 24;
  text("This is a computer-generated invoice and does not require a physical signature.", M, y, 7.5, regular, GREY); y -= 11;
  text("Supply within Telangana: GST charged as CGST + SGST.", M, y, 7.5, regular, GREY);

  return pdf.save();
}
