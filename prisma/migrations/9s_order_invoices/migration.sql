-- Order invoices: a GST invoice number per confirmed order, gap-free per financial year.
-- Additive only.

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "invoiceNo" TEXT,
ADD COLUMN     "invoicedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "InvoiceCounter" (
    "fy" TEXT NOT NULL,
    "last" INTEGER NOT NULL,

    CONSTRAINT "InvoiceCounter_pkey" PRIMARY KEY ("fy")
);

-- Like every table since 9l: closed to the public Supabase API; Prisma's role bypasses RLS.
ALTER TABLE "InvoiceCounter" ENABLE ROW LEVEL SECURITY;

-- CreateIndex
CREATE UNIQUE INDEX "Order_invoiceNo_key" ON "Order"("invoiceNo");
