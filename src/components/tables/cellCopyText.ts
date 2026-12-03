// The text a table cell's "نسخ" button copies: what the cell shows, on one
// line. null when there is nothing worth copying (empty, or the "—" the
// tables use for a missing value), so the cell gets no button.
export function cellCopyText(rendered: string | null | undefined): string | null {
  const text = (rendered ?? "").replace(/\s+/g, " ").trim();
  if (!text || text === "—" || text === "-") return null;
  return text;
}
