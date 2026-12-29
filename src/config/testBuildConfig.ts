import fs from "fs";
import path from "path";
import { isTestBuildSwitch, testBuildProblems } from "./testBuildEnv";

/** The switch written in an env file would be ignored and give a normal build. */
function refuseSwitchInEnvFiles(root: string): void {
  for (const name of fs.readdirSync(root)) {
    if (name !== ".env" && !name.startsWith(".env.")) continue;
    const text = fs.readFileSync(path.join(root, name), "utf8");
    if (/^\s*(export\s+)?VITE_TEST_BUILD\s*=/m.test(text))
      throw new Error(
        `Build stopped: VITE_TEST_BUILD is written in ${name}, where it is not read. Remove that line and set it in the shell.`,
      );
  }
}

/**
 * The part of the Vite config that depends on the switch. The switch comes from
 * the shell only (VITE_TEST_BUILD=1), so forge.config.ts and both bundles
 * always agree.
 *
 * A test build never reads `.env` (it holds production values and would fill
 * anything left unset): only the shell and `.env.test`.
 */
export function testBuildConfigFor(root: string) {
  refuseSwitchInEnvFiles(root);

  const isTestBuild = isTestBuildSwitch(process.env.VITE_TEST_BUILD);
  const define = { __TEST_BUILD__: JSON.stringify(isTestBuild) };
  if (!isTestBuild) return { define };

  const file = path.join(root, ".env.test");
  // Variables already set in the shell win over the file.
  if (fs.existsSync(file)) process.loadEnvFile(file);

  const problems = testBuildProblems(process.env);
  if (problems.length > 0) {
    throw new Error(
      `Test build stopped, set these in the shell or in .env.test (see .env.test.example):\n  ${problems.join("\n  ")}`,
    );
  }

  return { define, envDir: false as const };
}
