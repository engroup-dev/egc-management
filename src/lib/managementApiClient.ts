import { getUserData } from "./userStorage";

const MANAGEMENT_API_URL =
  (import.meta.env.VITE_MANAGEMENT_API_URL as string | undefined) ??
  "https://pdf-service.engroup.ly";

/**
 * fetch() wrapper for the management/reporting backend at MANAGEMENT_API_URL.
 * Adds the required system/requester identification headers to every request
 * without dropping any headers the caller already set.
 */
export const fetchManagementApi = async (
  path: string,
  init: RequestInit = {},
) => {
  const user = await getUserData();

  const response = fetch(`${MANAGEMENT_API_URL}${path}`, {
    ...init,
    headers: {
      "X-System-Name": "egc-dashboard",
      // Header values must be ISO-8859-1; names can contain Arabic/Unicode, so percent-encode.
      "X-Requester-Name": encodeURIComponent(user?.name ?? "unknown"),
      ...init.headers,
    },
  });
  if (!__TEST_BUILD__) return response;

  // Instead of the browser's "Failed to fetch". An address ending in .invalid
  // (https://pdf.invalid) means the test system has no printing service.
  return response.catch((err): Response => {
    console.error("pdf-service", err);
    throw new Error(
      new URL(MANAGEMENT_API_URL).hostname.endsWith(".invalid")
        ? "خدمة الطباعة غير متوفرة في النسخة التجريبية"
        : "تعذر الوصول إلى خدمة الطباعة",
    );
  });
};

/**
 * Readable reason of a failed pdf-service call. FastAPI answers
 * { detail: "..." } or { detail: [{ loc: [...], msg: "..." }] } — the
 * loc names the refused field (e.g. body → deposit → 3 → name).
 */
export const readManagementError = async (response: Response) => {
  let detail = "";
  try {
    const text = await response.text();
    try {
      const body = JSON.parse(text) as {
        detail?: string | { loc?: (string | number)[]; msg?: string }[];
      };
      if (typeof body.detail === "string") detail = body.detail;
      else if (Array.isArray(body.detail))
        detail = body.detail
          .map((d) =>
            [d.loc?.filter((x) => x !== "body").join(" → "), d.msg]
              .filter(Boolean)
              .join(": "),
          )
          .join(" | ");
      else detail = text;
    } catch {
      detail = text;
    }
  } catch {
    /* no body */
  }
  console.error("pdf-service", response.status, detail);
  return `${response.status}${detail ? ` — ${detail.slice(0, 300)}` : ""}`;
};
