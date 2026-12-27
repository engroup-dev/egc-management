// =====================================================================
// The BOQ quantity box, like a spreadsheet cell
// =====================================================================
// A plain number stays a number; a formula such as 2*(3.5+4)*0.2 shows
// its result and is kept. The database works out the same result itself
// (egc-api database/changes/20261226090000_boq_quantity_formula.sql,
// boq.eval_quantity_formula) — this copy (Fields has the same one) only lets the box show the
// result and refuse a broken formula before it is sent. Same rules there:
// Arabic digits, "٫" or "," as the decimal point, × x ÷, brackets, an
// optional leading "=".
// =====================================================================

const DIGITS: Record<string, string> = {
  "٠": "0", "١": "1", "٢": "2", "٣": "3", "٤": "4", "٥": "5", "٦": "6", "٧": "7", "٨": "8", "٩": "9",
  "۰": "0", "۱": "1", "۲": "2", "۳": "3", "۴": "4", "۵": "5", "۶": "6", "۷": "7", "۸": "8", "۹": "9",
  "٫": ".", ",": ".", "×": "*", x: "*", X: "*", "÷": "/",
};

/** One spelling: no spaces, no leading "=", Latin digits, * and /. "" when blank. */
export function normalizeFormula(text: string): string {
  return [...text.replace(/\s/g, "")].map((c) => DIGITS[c] ?? c).join("").replace(/^=/, "");
}

/** Just a number (no operators)? */
export function isPlainNumber(normalized: string): boolean {
  return /^[0-9]*\.?[0-9]+\.?$/.test(normalized);
}

export type FormulaResult = { ok: true; value: number; formula: string | null } | { ok: false; message: string };

/**
 * "1,500" could be 1500 or 1.5, so a comma before exactly three digits is
 * refused rather than guessed. "12,5" and "0,125" can only be decimals.
 */
function unclearComma(text: string): string | null {
  const latin = [...text.replace(/\s/g, "")].map((c) => (c === "," ? c : (DIGITS[c] ?? c))).join("");
  const m = /(?<![0-9.])([0-9]*[1-9][0-9]*),([0-9]{3})(?![0-9])/.exec(latin);
  return m && `الفاصلة غير واضحة: اكتب ${m[1]}${m[2]} أو ${m[1]}.${m[2]}`;
}

/**
 * The quantity for what was typed: { value, formula } where formula is
 * null for a plain number, or the reason it can't be used.
 */
export function evalQuantity(text: string): FormulaResult {
  const f = normalizeFormula(text);
  // Blank is no quantity; a lone "=" is an unfinished formula.
  if (f === "") return text.trim() === "" ? { ok: true, value: 0, formula: null } : { ok: false, message: "المعادلة غير صحيحة" };
  const unclear = unclearComma(text);
  if (unclear) return { ok: false, message: unclear };
  if (!/^[0-9.+*/()-]+$/.test(f) || !/[0-9]/.test(f)) {
    return { ok: false, message: "استخدم الأرقام و + - * / والأقواس فقط" };
  }

  let i = 0;
  const fail = (): never => {
    throw new Error("bad");
  };
  const number = (): number => {
    const m = /^[0-9]*\.?[0-9]+\.?|^[0-9]+\./.exec(f.slice(i));
    if (!m) return fail();
    i += m[0].length;
    return Number(m[0]);
  };
  // factor: [+-] factor | ( expr ) | number
  const factor = (): number => {
    const c = f[i];
    if (c === "+") { i++; return factor(); }
    if (c === "-") { i++; return -factor(); }
    if (c === "(") {
      i++;
      const v = expr();
      if (f[i] !== ")") fail();
      i++;
      return v;
    }
    return number();
  };
  const term = (): number => {
    let v = factor();
    while (f[i] === "*" || f[i] === "/") {
      const op = f[i++];
      const r = factor();
      if (op === "/" && r === 0) throw new Error("zero");
      v = op === "*" ? v * r : v / r;
    }
    return v;
  };
  const expr = (): number => {
    let v = term();
    while (f[i] === "+" || f[i] === "-") {
      const op = f[i++];
      const r = term();
      v = op === "+" ? v + r : v - r;
    }
    return v;
  };

  try {
    const v = expr();
    if (i !== f.length || !Number.isFinite(v)) fail();
    if (v < 0) return { ok: false, message: "ناتج المعادلة أقل من صفر" };
    return { ok: true, value: Math.round(v * 10000) / 10000, formula: isPlainNumber(f) ? null : f };
  } catch (e) {
    return { ok: false, message: (e as Error).message === "zero" ? "المعادلة فيها قسمة على صفر" : "المعادلة غير صحيحة" };
  }
}

/** A quantity for display: up to 4 decimals, no trailing zeros. */
export function formatQuantity(n: number | null | undefined): string {
  return Number(n ?? 0).toLocaleString("en-US", { maximumFractionDigits: 4, useGrouping: false });
}
