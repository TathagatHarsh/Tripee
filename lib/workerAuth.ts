import { createHash, timingSafeEqual } from "node:crypto";

/** True when the request carries `Bearer <secret>`; compared in constant time. An unset secret refuses everything. */
export function workerAuthorised(req: Request, secret: string | undefined): boolean {
  if (!secret) return false;
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(req.headers.get("authorization") ?? ""), digest(`Bearer ${secret}`));
}
