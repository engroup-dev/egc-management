/**
 * The rules of a test build (VITE_TEST_BUILD=1): every server address is set
 * explicitly, none of them is production, and sign-in goes through the API.
 * Plain functions, run by the Vite configs before anything is built and by the
 * test build's main process on every request.
 */

/** Addresses that fall back to production (or throw) when unset. */
const ADDRESSES = [
  "VITE_SUPABASE_URL",
  "VITE_API_URL",
  "VITE_FILES_API_URL",
  "VITE_MANAGEMENT_API_URL",
  "VITE_LOGS_API_URL",
];

/** Unset means off (no live updates), so it is only checked when given. */
const OPTIONAL_ADDRESSES = ["VITE_REVERB_URL"];

// The real pdf-service is one of them: it stores every request, so the test
// system runs its own copy.
const PRODUCTION_HOSTS = [
  "api.engroup.ly",
  "files.engroup.ly",
  "pdf-service.engroup.ly",
  "bhcprgzqhvnymthgtvtw.supabase.co",
  "102.203.200.52",
  "217.76.51.227",
];

function hostOf(address: string): string | null {
  try {
    return new URL(address).hostname.toLowerCase().replace(/\.+$/, "") || null;
  } catch {
    return null;
  }
}

/** Whether an address (http, ws, ...) is on a production server. */
export function isProductionAddress(address: string): boolean {
  const host = hostOf(address);
  return host !== null && PRODUCTION_HOSTS.includes(host);
}

/** What is wrong with a test build's environment; empty when it may be built. */
export function testBuildProblems(
  env: Record<string, string | undefined>,
): string[] {
  const problems: string[] = [];

  for (const name of [...ADDRESSES, "VITE_SUPABASE_ANON_KEY", ...OPTIONAL_ADDRESSES]) {
    const value = env[name]?.trim();

    if (!value) {
      if (!OPTIONAL_ADDRESSES.includes(name)) problems.push(`${name} is not set`);
      continue;
    }
    if (name === "VITE_SUPABASE_ANON_KEY") continue;

    const host = hostOf(value);
    if (!host) problems.push(`${name} is not a full address (https://...)`);
    else if (isProductionAddress(value))
      problems.push(`${name} points at production (${host})`);
  }

  // The test system has no Supabase, so without this nobody could sign in. The
  // app compares it with "1" exactly, so a stray space must not pass here.
  if (env.VITE_API_AUTH !== "1")
    problems.push("VITE_API_AUTH is not 1 (sign-in through the API)");

  return problems;
}

/**
 * The switch. A mistyped value must not quietly give a normal (production)
 * build: cmd's `set VITE_TEST_BUILD=1 && ...` leaves a trailing space.
 */
export function isTestBuildSwitch(value: string | undefined): boolean {
  const trimmed = value?.trim() ?? "";
  if (trimmed === "1") return true;
  if (trimmed === "" || trimmed === "0") return false;
  throw new Error(`VITE_TEST_BUILD="${value}" is not understood: use 1 for a test build, or leave it unset`);
}
