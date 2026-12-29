/**
 * The address rule of a test build (VITE_TEST_BUILD=1): every server address
 * is set explicitly and none of them is production. Plain function, run by the
 * Vite configs before anything is built.
 */

/** Addresses that fall back to production (or throw) when unset. */
const ADDRESSES = [
  "VITE_SUPABASE_URL",
  "VITE_API_URL",
  "VITE_FILES_API_URL",
  "VITE_MANAGEMENT_API_URL",
  "VITE_LOGS_API_URL",
];

/** Unset means off, so these are only checked when given. */
const OPTIONAL_ADDRESSES = ["VITE_REVERB_URL"];

// pdf-service.engroup.ly is deliberately not here: printing may be pointed at
// the real one once the owner allows it, by setting it explicitly.
const PRODUCTION_HOSTS = [
  "api.engroup.ly",
  "files.engroup.ly",
  "bhcprgzqhvnymthgtvtw.supabase.co",
  "102.203.200.52",
];

function hostOf(address: string): string | null {
  try {
    return new URL(address).hostname.replace(/\.$/, "") || null;
  } catch {
    return null;
  }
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
    else if (PRODUCTION_HOSTS.includes(host))
      problems.push(`${name} points at production (${host})`);
  }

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
