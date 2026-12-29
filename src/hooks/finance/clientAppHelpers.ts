// Small pure helpers for the client app (unit-tested in clientAppHelpers.test.ts).

import type { MoneyStatus } from "./useMoney";

/** A receipt and its signed link, kept together. */
export interface ReceiptFile {
  path: string;
  url: string;
}

/**
 * Each receipt path with its own signed url, in the paths' order. A path
 * whose link failed is left out, so a link can never end up next to
 * another receipt's path (a PDF shown as a photo, or the wrong receipt).
 */
export function pairSignedUrls(
  paths: string[],
  signed: { path: string | null; signedUrl: string | null }[] | null | undefined,
): ReceiptFile[] {
  const byPath = new Map<string, string>();
  for (const s of signed ?? []) {
    if (s.path && s.signedUrl) byPath.set(s.path, s.signedUrl);
  }
  return paths.flatMap((path) => {
    const url = byPath.get(path);
    return url ? [{ path, url }] : [];
  });
}

/** Today's date in Tripoli as YYYY-MM-DD (UTC would give yesterday until 02:00). */
export function libyaToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Tripoli",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/**
 * Is a «المالية» entry waiting for review on this payment? Then receive,
 * reject and cancel are refused by the server.
 */
export function isOnHold(movement: { status: MoneyStatus } | null | undefined): boolean {
  return movement?.status === "pending" || movement?.status === "returned";
}
