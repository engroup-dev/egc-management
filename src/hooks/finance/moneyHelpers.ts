// Pure helpers for recording money (unit-tested in moneyHelpers.test.ts).
import { ApiError } from "../../lib/apiError";

export const MAX_MONEY_FILES = 6;
export const MAX_MONEY_FILE_BYTES = 10 * 1024 * 1024;
/** Accepted receipt types, with the extension each is stored under. */
export const MONEY_FILE_TYPES: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "application/pdf": "pdf",
};

/**
 * A typed amount as a number: Arabic-Indic and Persian digits, `,` `،` `٬`
 * between groups of three, `٫` or `.` before the decimals. Null when empty,
 * not above zero, over two decimals, or a separator is out of place ("25,50"
 * is refused rather than read as 2550).
 */
export function parseAmount(text: string): number | null {
  const s = text
    .trim()
    .replace(/[٠-٩۰-۹]/g, (d) => String(d.charCodeAt(0) & 0xf))
    .replace(/[،٬]/g, ",")
    .replace(/٫/g, ".");
  if (!/^(\d+|\d{1,3}(,\d{3})+)(\.\d{0,2})?$/.test(s)) return null;
  const n = Number(s.replace(/,/g, ""));
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** The server answered and said no, so asking the same again changes nothing. */
export function isRefusal(error: unknown): boolean {
  return error instanceof ApiError && error.status >= 400 && error.status < 500;
}

/**
 * Whether a failed send certainly saved nothing, so its uploads can go. A lost
 * reply, a server error, a timeout or a 409 may mean the entry is there.
 */
export function shouldRemoveUploads(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.status >= 400 &&
    error.status < 500 &&
    error.status !== 408 &&
    error.status !== 409
  );
}

/**
 * The database's 409: the one-time key already made an entry with other values,
 * or (on an edit) the version moved on. A storage 409 carries no code.
 */
export function isUsedKey(error: unknown): boolean {
  return error instanceof ApiError && error.status === 409 && error.code === "23505";
}

/** What a form keeps between sends of one entry. */
export interface SendMemory {
  /** Files already uploaded, so pressing send again doesn't upload them again. */
  stored: Map<File, string>;
  /** `sendCore` of each send that left and got no reply. */
  unanswered: Set<string>;
}

export const newSendMemory = (): SendMemory => ({ stored: new Map(), unanswered: new Set() });

/** The duplicate warning, or null when nothing looks the same. */
export function duplicateTitle(found: { same_amount: boolean; same_transfer: boolean }): string | null {
  return (
    [
      found.same_amount && "توجد حركة بنفس المبلغ والتاريخ",
      found.same_transfer && "رقم الحوالة مسجّل من قبل",
    ]
      .filter(Boolean)
      .join("، و") || null
  );
}

/** What the server's resend check compares, plus the one-time key. */
export function sendCore(v: {
  clientKey: string;
  kind: string;
  currency: string;
  amount: number;
  projectId: string | null;
  date: string;
}): string {
  return JSON.stringify([v.clientKey, v.kind, v.currency, v.amount, v.projectId, v.date]);
}

/** The same for a hold on a client's payment, whose project and currency are fixed. */
export function holdCore(
  clientKey: string,
  v: { paymentId: string; method: string; amount: number; date: string },
): string {
  return JSON.stringify([clientKey, v.paymentId, v.method, v.amount, v.date]);
}

/**
 * Records a failed send and returns the uploads to delete. `sent` is false
 * when an upload failed, so the entry never left. Once any send may have been
 * saved, nothing is deleted or forgotten, whatever refuses the next one.
 */
export function rememberFailure(memory: SendMemory, core: string, error: unknown, sent: boolean): string[] {
  const noReply = !(error instanceof ApiError) || error.status >= 500 || error.status === 408;
  if (sent && noReply) memory.unanswered.add(core);
  if (memory.unanswered.size > 0 || !shouldRemoveUploads(error)) return [];
  const paths = [...memory.stored.values()];
  memory.stored.clear();
  return paths;
}

/**
 * Money text as the server stores it (public._money_text in egc-api): control
 * characters out, Arabic and direction marks kept. A one-line field gets a
 * space for a new line or tab; `lines` keeps them, for descriptions. Null when
 * nothing is left. Clean before sending, so a resend's answer still matches.
 */
export function cleanMoneyText(text: string | null | undefined, lines = false): string | null {
  const kept = (text ?? "")
    .replace(/\0/g, "")
    .replace(/\r\n?/g, "\n")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0001-\u0008\u000B-\u001F\u007F-\u009F]/g, "");
  return (lines ? kept : kept.replace(/\s*[\t\n]+\s*/g, " ")).trim() || null;
}

/**
 * A resend with the same one-time key is answered with the first entry, and
 * the server compares only kind, currency, amount, project and date. True when
 * the rest of what was just sent is not what that entry holds.
 */
export function differsFromSent(
  saved: { party_name: string | null; transfer_number: string | null; description: string | null; files: string[] },
  sent: { partyName: string; transferNumber: string | null; description: string | null },
  paths: string[],
): boolean {
  return (
    cleanMoneyText(saved.party_name) !== cleanMoneyText(sent.partyName) ||
    cleanMoneyText(saved.transfer_number) !== cleanMoneyText(sent.transferNumber) ||
    cleanMoneyText(saved.description, true) !== cleanMoneyText(sent.description, true) ||
    saved.files.join("\n") !== paths.join("\n")
  );
}

/**
 * What the answer to a new entry means. "older": it isn't what was typed, or
 * counts nowhere, so the form keeps it. The rest hold exactly what was typed,
 * but a resend's first entry may have been reviewed in the meantime.
 */
export function sendOutcome(answer: {
  status: "pending" | "returned" | "accepted" | "declined";
  differs: boolean;
}): "older" | "sent" | "returned" | "accepted" {
  if (answer.differs || answer.status === "declined") return "older";
  return answer.status === "pending" ? "sent" : answer.status;
}

/** Whether a correction may switch cash and bank: a client's payment is corrected on its own page. */
export function canChangeKind(
  movement: { client_payment_id: string | null } | undefined,
  access: { cash: boolean; bank: boolean } | undefined,
): boolean {
  return !!movement && !movement.client_payment_id && !!access?.cash && !!access.bank;
}

/** The amount in a correction; `dollars` is what a switch to bank set aside. */
export interface TypedAmount {
  amountText: string;
  currency: "LYD" | "USD";
  dollars: string | null;
}

/**
 * Bank is LYD only, so a dollar amount is cleared, never read as dinars. Back
 * to cash it returns, unless a dinar amount was typed since: that stays LYD.
 */
export function amountForKind(v: TypedAmount, kind: "cash" | "bank"): TypedAmount {
  if (kind === "bank") {
    return v.currency === "USD" ? { amountText: "", currency: "LYD", dollars: v.amountText } : v;
  }
  return v.dollars !== null && !v.amountText.trim()
    ? { amountText: v.dollars, currency: "USD", dollars: null }
    : { ...v, dollars: null };
}

/** Adds picked files to the list; the ones that can't be sent are left out and named. */
export function pickFiles<T>(
  current: T[],
  picked: File[],
): { files: (T | { file: File })[]; problem: string | null } {
  const files: (T | { file: File })[] = [...current];
  let problem: string | null = null;
  for (const file of picked) {
    if (!MONEY_FILE_TYPES[file.type]) problem = `«${file.name}»: الملفات المقبولة JPEG وPNG وWebP وPDF فقط`;
    else if (file.size > MAX_MONEY_FILE_BYTES) problem = `«${file.name}»: أكبر من 10 م.ب`;
    else if (files.length >= MAX_MONEY_FILES) problem = "أقصى عدد للملفات 6";
    else files.push({ file });
  }
  return { files, problem };
}
