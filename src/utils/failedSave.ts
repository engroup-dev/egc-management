/** What to tell the user about a save that failed: our own Arabic message, never a raw English one. */
export function saveErrorText(error: { message?: string } | null | undefined): string {
  const message = error?.message?.trim() ?? "";
  return /[\u0600-\u06FF]/.test(message) ? message : "حدث خطأ في الخادم";
}

/** Drafts still to save: drops what was sent, keeps anything typed since. */
export function dropSaved(
  drafts: Record<string, string>,
  sent: Record<string, string>,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(drafts).filter(([id, text]) => sent[id] !== text),
  );
}

/** The API and Supabase give the same code when the password isn't a new one. */
export function changePasswordErrorText(error: unknown): string {
  return (error as { code?: string } | null)?.code === "same_password"
    ? "اختر كلمة مرور جديدة تختلف عن الحالية"
    : "حدث خطأ أثناء تغيير كلمة المرور";
}
