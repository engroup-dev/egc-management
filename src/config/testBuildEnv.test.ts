import { test } from "node:test";
import assert from "node:assert/strict";
import { isProductionAddress, isTestBuildSwitch, testBuildProblems } from "./testBuildEnv";

const good = {
  VITE_SUPABASE_URL: "https://test.supabase.invalid",
  VITE_SUPABASE_ANON_KEY: "anon",
  VITE_API_URL: "https://api-staging.engroup.ly",
  VITE_FILES_API_URL: "https://files.invalid",
  VITE_MANAGEMENT_API_URL: "https://pdf.invalid",
  VITE_LOGS_API_URL: "https://logs.invalid",
  VITE_API_AUTH: "1",
};

test("a full set of test addresses passes", () => {
  assert.deepEqual(testBuildProblems(good), []);
});

test("every unset variable is named", () => {
  assert.deepEqual(
    testBuildProblems({}),
    [
      ...[
        "VITE_SUPABASE_URL",
        "VITE_API_URL",
        "VITE_FILES_API_URL",
        "VITE_MANAGEMENT_API_URL",
        "VITE_LOGS_API_URL",
        "VITE_SUPABASE_ANON_KEY",
      ].map((name) => `${name} is not set`),
      "VITE_API_AUTH is not 1 (sign-in through the API)",
    ],
  );
});

test("blank counts as unset", () => {
  assert.deepEqual(testBuildProblems({ ...good, VITE_API_URL: "  " }), [
    "VITE_API_URL is not set",
  ]);
});

test("sign-in through the API is required, written exactly as the app reads it", () => {
  for (const value of [undefined, "", "0", "true", "1 "])
    assert.deepEqual(
      testBuildProblems({ ...good, VITE_API_AUTH: value }),
      ["VITE_API_AUTH is not 1 (sign-in through the API)"],
      String(value),
    );
});

test("live updates are optional", () => {
  assert.deepEqual(
    testBuildProblems({
      ...good,
      VITE_REVERB_URL: "wss://api-staging.engroup.ly",
      VITE_REVERB_KEY: "",
    }),
    [],
  );
});

test("production addresses are refused", () => {
  for (const [name, value] of [
    ["VITE_API_URL", "https://api.engroup.ly"],
    ["VITE_API_URL", "https://API.engroup.ly./"],
    ["VITE_FILES_API_URL", "https://files.engroup.ly"],
    ["VITE_SUPABASE_URL", "https://bhcprgzqhvnymthgtvtw.supabase.co"],
    ["VITE_LOGS_API_URL", "http://102.203.200.52"],
    ["VITE_API_URL", "https://217.76.51.227"],
    ["VITE_REVERB_URL", "wss://api.engroup.ly"],
  ]) {
    const problems = testBuildProblems({ ...good, [name]: value });
    assert.equal(problems.length, 1, `${name}=${value}`);
    assert.match(problems[0], new RegExp(`^${name} points at production`));
  }
});

test("an address without a scheme is refused", () => {
  assert.deepEqual(testBuildProblems({ ...good, VITE_API_URL: "api.engroup.ly" }), [
    "VITE_API_URL is not a full address (https://...)",
  ]);
});

test("the real printing service is refused", () => {
  assert.deepEqual(
    testBuildProblems({ ...good, VITE_MANAGEMENT_API_URL: "https://pdf-service.engroup.ly" }),
    ["VITE_MANAGEMENT_API_URL points at production (pdf-service.engroup.ly)"],
  );
});

test("a production link is recognised however its host is written", () => {
  for (const address of [
    "https://bhcprgzqhvnymthgtvtw.supabase.co/storage/v1/object/public/a/b.jpg",
    "https://someone@api.engroup.ly/x",
    "https://FILES.ENGROUP.LY./x",
    "https://pdf-service.engroup.ly:443/x",
    "wss://api.engroup.ly/app/key",
    "ws://102.203.200.52/",
    "http://217.76.51.227:8080/x",
  ])
    assert.equal(isProductionAddress(address), true, address);

  for (const address of [
    "https://api-staging.engroup.ly",
    "https://api.engroup.ly@example.invalid/",
    "https://example.invalid/?u=https://api.engroup.ly",
    "file:///opt/app/index.html",
    "http://localhost:5173/",
    "not an address",
  ])
    assert.equal(isProductionAddress(address), false, address);
});

test("the switch is on for 1 only, and a mistyped value stops the build", () => {
  assert.equal(isTestBuildSwitch("1"), true);
  assert.equal(isTestBuildSwitch("1 "), true);
  assert.equal(isTestBuildSwitch(undefined), false);
  assert.equal(isTestBuildSwitch(""), false);
  assert.equal(isTestBuildSwitch("0"), false);
  assert.throws(() => isTestBuildSwitch("true"), /VITE_TEST_BUILD/);
});
