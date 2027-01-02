import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { testBuildConfigFor } from "./testBuildConfig";

const values = `VITE_SUPABASE_URL=https://test.supabase.invalid
VITE_SUPABASE_ANON_KEY=anon
VITE_API_URL=https://api-staging.engroup.ly
VITE_FILES_API_URL=https://files.invalid
VITE_MANAGEMENT_API_URL=https://pdf.invalid
VITE_LOGS_API_URL=https://logs.invalid
VITE_API_AUTH=1
`;

const before = { ...process.env };
let root: string;

const restoreEnv = () => {
  for (const name of Object.keys(process.env))
    if (name.startsWith("VITE_")) delete process.env[name];
  for (const [name, value] of Object.entries(before))
    if (name.startsWith("VITE_")) process.env[name] = value;
};

beforeEach(() => {
  for (const name of Object.keys(process.env))
    if (name.startsWith("VITE_")) delete process.env[name];
  root = fs.mkdtempSync(path.join(os.tmpdir(), "egc-test-build-"));
});

afterEach(() => {
  restoreEnv();
  fs.rmSync(root, { recursive: true, force: true });
});

const write = (name: string, text: string) =>
  fs.writeFileSync(path.join(root, name), text);

test("a normal build leaves Vite's env files alone", () => {
  write(".env", "VITE_API_URL=https://api.engroup.ly\n");
  assert.deepEqual(testBuildConfigFor(root), {
    define: { __TEST_BUILD__: "false" },
  });
});

test("a test build reads .env.test and turns Vite's env files off", () => {
  process.env.VITE_TEST_BUILD = "1";
  write(".env.test", values);
  assert.deepEqual(testBuildConfigFor(root), {
    define: { __TEST_BUILD__: "true" },
    envDir: false,
  });
});

test("a test build stops on a problem, and .env does not fill the gap", () => {
  process.env.VITE_TEST_BUILD = "1";
  write(".env", "VITE_API_URL=https://api-staging.engroup.ly\n");
  write(".env.test", values.replace(/^VITE_API_URL=.*\n/m, ""));
  assert.throws(() => testBuildConfigFor(root), /VITE_API_URL is not set/);
});

test("the switch written in an env file stops the build", () => {
  for (const name of [".env", ".env.test"]) {
    write(name, "VITE_TEST_BUILD=1\n");
    assert.throws(
      () => testBuildConfigFor(root),
      new RegExp(`VITE_TEST_BUILD is written in ${name.replace(/\./g, "\\.")},`),
    );
    fs.rmSync(path.join(root, name));
  }
});

test("a commented mention of the switch is not a line that sets it", () => {
  write(".env.test.example", "#   VITE_TEST_BUILD=1 npm run make\n");
  assert.deepEqual(testBuildConfigFor(root), {
    define: { __TEST_BUILD__: "false" },
  });
});
