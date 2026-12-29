import { test } from "node:test";
import assert from "node:assert/strict";
import { QueryClient } from "@tanstack/react-query";
import { shouldPersistQuery } from "./queryPersister";

test("money entries stay out of the on-disk cache, the menu's access doesn't", () => {
  const client = new QueryClient();
  const persisted = (queryKey: unknown[]) => {
    client.setQueryData(queryKey, {});
    const query = client.getQueryCache().find({ queryKey });
    assert.ok(query);
    return shouldPersistQuery(query);
  };
  for (const key of [
    ["money", "movement", "m1"],
    ["money", "review", {}],
    ["money", "totals"],
    ["money", "file-urls", "m1"],
  ]) {
    assert.equal(persisted(key), false, String(key[1]));
  }
  assert.equal(persisted(["money", "access"]), true);
  assert.equal(persisted(["projects"]), true);
  client.clear();
});
