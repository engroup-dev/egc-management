// Small pure helpers for the client app (unit-tested in clientAppHelpers.test.ts).

import { cleanMoneyText } from "./moneyHelpers";
import type { MoneyAccess, MoneyKind, MoneyStatus } from "./useMoney";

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

/**
 * Whether finance can press «تأكيد الاستلام». A bank request the client sent no
 * receipt for only when that sends it to review, where finance attaches one.
 */
export function canConfirmPayment(
  p: { status: string; method: "cash" | "bank"; movement?: { status: MoneyStatus } | null },
  moneyInOn: boolean,
): boolean {
  if (isOnHold(p.movement)) return false;
  if (p.status === "submitted") return true;
  return (p.status === "sent" || p.status === "seen") && (p.method === "cash" || moneyInOn);
}

/**
 * How this person may record a client's payment: with the money_in switch on,
 * cash needs money_in_cash and bank money_in_bank. No answer counts as off:
 * the server refuses by itself.
 */
export function recordableMethods(access: MoneyAccess | undefined): MoneyKind[] {
  const all: MoneyKind[] = ["cash", "bank"];
  return access?.in_enabled ? all.filter((kind) => access[kind]) : all;
}

/**
 * A hold resent with the same one-time key is answered with the first entry.
 * True when that entry is not what was just sent.
 */
export function differsFromHeld(
  saved: {
    kind: "cash" | "bank";
    amount: number;
    date: string;
    party_name: string | null;
    transfer_number: string | null;
    description: string | null;
    files: string[];
  },
  sent: {
    method: "cash" | "bank";
    amount: number;
    date: string;
    partyName: string;
    transferNumber: string | null;
    description: string | null;
  },
  paths: string[],
): boolean {
  return (
    saved.kind !== sent.method ||
    Number(saved.amount) !== sent.amount ||
    saved.date !== sent.date ||
    cleanMoneyText(saved.party_name) !== cleanMoneyText(sent.partyName) ||
    cleanMoneyText(saved.transfer_number) !== cleanMoneyText(sent.transferNumber) ||
    cleanMoneyText(saved.description, true) !== cleanMoneyText(sent.description, true) ||
    saved.files.join("\n") !== paths.join("\n")
  );
}
