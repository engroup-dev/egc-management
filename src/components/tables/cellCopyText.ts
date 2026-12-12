// The text a table cell's "نسخ" button copies. null when there is nothing
// worth copying (empty, or the "—" the tables use for a missing value), so
// the cell gets no button.
//
// Amount cells copy only the number, ready to paste into a calculator or a
// sheet: no currency, no percentage shown beside it, no thousands commas,
// and a leading minus for negatives ("-LYD 2,400.00" → "-2400.00").
// Any other cell copies its text, on one line.

// An amount after a currency code, with the minus on either side:
// "LYD 383.90", "-LYD 2,400.00", "LYD 2,400.00-".
const AMOUNT = /([-−])?\s*(?:LYD|USD|EUR|GBP|EGP|TND|TRY|AED)\s*([-−])?\s*(\d[\d,]*(?:\.\d+)?)\s*([-−])?/;
// A cell that is only a number or a percentage: "91", "12.5%".
const BARE_NUMBER = /^([-−])?(\d[\d,]*(?:\.\d+)?)%?$/;
// Direction marks the browser may keep around right-to-left numbers.
const BIDI_MARKS = /[‎‏‪-‮⁦-⁩]/g;

export function cellCopyText(rendered: string | null | undefined): string | null {
  const text = (rendered ?? "").replace(BIDI_MARKS, "").replace(/\s+/g, " ").trim();
  if (!text || text === "—" || text === "-") return null;

  const amount = text.match(AMOUNT);
  if (amount) {
    const negative = Boolean(amount[1] || amount[2] || amount[4]);
    return (negative ? "-" : "") + amount[3].replace(/,/g, "");
  }

  const bare = text.match(BARE_NUMBER);
  if (bare) return (bare[1] ? "-" : "") + bare[2].replace(/,/g, "");

  return text;
}
