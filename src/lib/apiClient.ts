import { supabase } from "./supabaseClient";

const API_URL =
  (import.meta.env.VITE_API_URL as string | undefined) ??
  "https://api.engroup.ly";

/**
 * Whether this build talks to the API at all. Off (no VITE_API_URL) means
 * every module keeps calling Supabase directly, as before the API existed.
 */
export const API_ENABLED = Boolean(import.meta.env.VITE_API_URL);

/**
 * Whether sign-in goes through the API too (its own token) instead of
 * Supabase Auth. Separate from API_ENABLED so data-through-API and
 * sign-in-through-API can roll out on their own.
 */
export const API_AUTH = API_ENABLED && import.meta.env.VITE_API_AUTH === "1";

const API_TOKEN_KEY = "egc.api.token";

// In-memory copy so requests don't read localStorage every time.
let apiToken: string | null = readStoredApiToken();

function readStoredApiToken(): string | null {
  try {
    return window.localStorage.getItem(API_TOKEN_KEY);
  } catch {
    return null;
  }
}

/** The API token stored after sign-in (API_AUTH only). */
export function getApiToken(): string | null {
  return apiToken;
}

export function setApiToken(token: string | null): void {
  apiToken = token;
  try {
    if (token) window.localStorage.setItem(API_TOKEN_KEY, token);
    else window.localStorage.removeItem(API_TOKEN_KEY);
  } catch {
    // Storage unavailable: the in-memory copy still serves this run.
  }
}

const unauthorizedListeners = new Set<() => void>();

/**
 * Called when the API answers 401 while API_AUTH is on: the token is gone
 * or expired and has already been cleared. The auth layer signs out.
 */
export function onApiUnauthorized(listener: () => void): () => void {
  unauthorizedListeners.add(listener);
  return () => {
    unauthorizedListeners.delete(listener);
  };
}

/**
 * Client for the EGC Laravel API (egc-api), which is taking over from direct
 * Supabase queries one module at a time. Every request carries the user's
 * Supabase access token, or with API_AUTH the API's own token; the API runs
 * its queries as that user, so the same RLS rules apply.
 */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** Laravel validation errors, keyed by field. */
    readonly errors?: Record<string, string[]>,
    /** Postgres error code (e.g. "23505"), when the database refused. */
    readonly code?: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

type Query = Record<string, string | number | boolean | null | undefined>;

type RequestOptions = {
  query?: Query;
  /** Sent as JSON. */
  body?: unknown;
  /** Sent as-is (file uploads), with `contentType`. */
  rawBody?: Blob | ArrayBuffer | Uint8Array;
  contentType?: string;
  signal?: AbortSignal;
  /** Send no token (sign-in, before there is one). */
  anonymous?: boolean;
};

const NETWORK_ERROR = "تعذر الاتصال بالخادم";

// Which app made the change: the audit logs keep it. The OS comes from the
// main process once ("win32", "darwin", "linux"), as in sessionTracking.
let clientInfo: Promise<string> | null = null;
function clientInfoHeader(): Promise<string> {
  clientInfo ??= Promise.resolve(window.electronAPI?.getSystemInfo?.())
    .then((info) => info?.platform || "unknown")
    .catch(() => "unknown")
    .then((platform) => `egc-desktop; platform=${platform}`);
  return clientInfo;
}

async function accessToken(): Promise<string> {
  if (API_AUTH) {
    if (!apiToken) throw new Error("انتهت الجلسة، يرجى تسجيل الدخول من جديد");
    return apiToken;
  }
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error("انتهت الجلسة، يرجى تسجيل الدخول من جديد");
  return token;
}

function buildUrl(path: string, query?: Query): string {
  const url = new URL(`/api/v1${path}`, API_URL);
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== null) {
      url.searchParams.set(key, String(value));
    }
  }
  return url.toString();
}

async function request<T>(
  method: string,
  path: string,
  { query, body, rawBody, contentType, signal, anonymous }: RequestOptions = {},
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    "X-Client-Info": await clientInfoHeader(),
  };
  if (!anonymous) headers.Authorization = `Bearer ${await accessToken()}`;
  let payload: BodyInit | undefined;
  if (rawBody !== undefined) {
    headers["Content-Type"] = contentType || "application/octet-stream";
    payload = rawBody as BodyInit;
  } else if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }

  let res: Response;
  try {
    res = await fetch(buildUrl(path, query), {
      method,
      headers,
      body: payload,
      signal,
    });
  } catch (err) {
    if ((err as Error).name === "AbortError") throw err;
    throw new Error(NETWORK_ERROR);
  }

  const json = res.status === 204 ? null : await res.json().catch(() => null);

  if (!res.ok) {
    if (res.status === 401 && API_AUTH && !anonymous && apiToken) {
      setApiToken(null);
      unauthorizedListeners.forEach((l) => l());
    }
    throw new ApiError(
      typeof json?.message === "string" ? json.message : res.statusText,
      res.status,
      json?.errors,
      typeof json?.code === "string" ? json.code : undefined,
    );
  }

  return json as T;
}

export const api = {
  get: <T>(path: string, options?: Omit<RequestOptions, "body">) =>
    request<T>("GET", path, options),
  post: <T>(path: string, body?: unknown, options?: RequestOptions) =>
    request<T>("POST", path, { ...options, body }),
  patch: <T>(path: string, body?: unknown, options?: RequestOptions) =>
    request<T>("PATCH", path, { ...options, body }),
  put: <T>(path: string, body?: unknown, options?: RequestOptions) =>
    request<T>("PUT", path, { ...options, body }),
  delete: <T = void>(path: string, options?: RequestOptions) =>
    request<T>("DELETE", path, options),
  /** POSTs a file as the raw request body. */
  upload: <T>(
    path: string,
    file: Blob | ArrayBuffer | Uint8Array,
    contentType: string,
    options?: Omit<RequestOptions, "body" | "rawBody" | "contentType">,
  ) => request<T>("POST", path, { ...options, rawBody: file, contentType }),
};

/**
 * An API call as a Supabase-style `{ data, error }`, for code written against
 * PostgREST results: `data` is the response's `data` (null for writes that
 * return none), `error` the ApiError instead of throwing.
 */
export async function asResult<T = null>(
  call: Promise<{ data?: T } | null | undefined>,
): Promise<{ data: T; error: null } | { data: null; error: Error }> {
  try {
    // Writes answer without `data`; their result is null, as Supabase's was.
    return { data: ((await call)?.data ?? null) as T, error: null };
  } catch (err) {
    return { data: null, error: err instanceof Error ? err : new Error(String(err)) };
  }
}

/** Base URL of the API, for building public file links. */
export const API_BASE_URL = API_URL;
