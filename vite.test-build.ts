import fs from "fs";
import path from "path";
import type { UserConfig } from "vite";
import { isTestBuildSwitch, testBuildProblems } from "./src/config/testBuildEnv";

/**
 * Shared by the main and renderer Vite configs. The switch comes from the shell
 * only (VITE_TEST_BUILD=1), so forge.config.ts and both bundles always agree.
 *
 * A test build never reads `.env` (it holds production values and would fill
 * anything left unset): only the shell and `.env.test`.
 */
export function testBuildConfig(): UserConfig {
  const isTestBuild = isTestBuildSwitch(process.env.VITE_TEST_BUILD);
  const define = { __TEST_BUILD__: JSON.stringify(isTestBuild) };
  if (!isTestBuild) return { define };

  const file = path.resolve(__dirname, ".env.test");
  // Variables already set in the shell win over the file.
  if (fs.existsSync(file)) process.loadEnvFile(file);

  const problems = testBuildProblems(process.env);
  if (problems.length > 0) {
    throw new Error(
      `Test build stopped, set these in the shell or in .env.test (see .env.test.example):\n  ${problems.join("\n  ")}`,
    );
  }

  return { define, envDir: false };
}
