// The text a table cell's "نسخ" button copies. null when there is nothing
// worth copying (empty, or the "—" the tables use for a missing value), so
// the cell gets no button.
//
// Amount cells copy only the number, ready to paste into a calculator or a
// sheet: no currency, no percentage shown beside it, no thousands commas,
// and a leading minus for negatives ("-LYD 2,400.00" → "-2400.00").
// A cell with amounts in two currencies copies each with its currency.
// Any other cell copies its text, on one line. "$" counts only in a cell that
// holds nothing but amounts: in "مشروع $5" it is part of the name.

// An amount after a currency code or "$", with the minus on either side:
// "LYD 383.90", "-LYD 2,400.00", "LYD 2,400.00-", "$500.00". A minus right
// before the next currency belongs to that next amount.
const CURRENCY = "LYD|USD|EUR|GBP|EGP|TND|TRY|AED|\\$";
const AMOUNT = new RegExp(
  `([-−])?\\s*(${CURRENCY})\\s*([-−])?\\s*(\\d[\\d,]*(?:\\.\\d+)?)(?:\\s*([-−])(?!\\s*(?:${CURRENCY})))?`,
  "g",
);
// A cell that is only a number or a percentage: "91", "12.5%".
const BARE_NUMBER = /^([-−])?(\d[\d,]*(?:\.\d+)?)%?$/;
// Direction marks the browser may keep around right-to-left numbers.
const BIDI_MARKS = /[‎‏‪-‮⁦-⁩]/g;

export function cellCopyText(rendered: string | null | undefined): string | null {
  const text = (rendered ?? "").replace(BIDI_MARKS, "").replace(/\s+/g, " ").trim();
  if (!text || text === "—" || text === "-") return null;

  const onlyAmounts = !text.replace(AMOUNT, "").replace(/\d+(?:\.\d+)?%/g, "").trim();
  const found = [...text.matchAll(AMOUNT)].filter((m) => onlyAmounts || m[2] !== "$");
  const amounts = found.map((m) => ({
    currency: m[2] === "$" ? "USD" : m[2],
    number: (m[1] || m[3] || m[5] ? "-" : "") + m[4].replace(/,/g, ""),
  }));
  if (new Set(amounts.map((a) => a.currency)).size > 1) {
    return amounts.map((a) => `${a.currency} ${a.number}`).join(" ");
  }
  if (amounts.length > 0) return amounts[0].number;

  const bare = text.match(BARE_NUMBER);
  if (bare) return (bare[1] ? "-" : "") + bare[2].replace(/,/g, "");

  return text;
}
