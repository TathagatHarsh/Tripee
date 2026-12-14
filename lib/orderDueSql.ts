import "server-only";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";

/**
 * When an order was promised, in SQL: the same rule as `dueAt()` in lib/orders,
 * which every order page displays. The customer's chosen time first, then the
 * slot's lead counted from confirmation. tests/orderDueSql.integration.test.ts
 * holds the two to the same answers.
 *
 * It lives in one place because three hand-copied versions drifted: the bell
 * kept `createdAt + leadHours` after scheduled delivery arrived, and flagged an
 * order booked for tomorrow as late two hours after it was placed.
 */
export const ORDER_DUE = Prisma.sql`COALESCE("dueAt", "requestedFor", COALESCE("confirmedAt", "createdAt") + ("leadHours" * interval '1 hour'))`;

/** Open orders past their promised time. Delivered and cancelled ones have no window left to miss. */
export function overdueWhere(now: Date): Prisma.Sql {
  return Prisma.sql`status IN ('draft', 'confirmed', 'in_kitchen', 'out_for_delivery') AND ${ORDER_DUE} < ${now}`;
}

export async function overdueOrderCount(now: Date): Promise<number> {
  const [row] = await db.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM "Order" WHERE ${overdueWhere(now)}`;
  return Number(row?.n ?? 0);
}
