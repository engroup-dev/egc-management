import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeContractorsArgs } from "./mergeContractorsArgs";

const base = {
  survivorId: "s-1",
  loserId: "l-1",
  firstName: "مقاول تجريبي",
  lastName: null,
  email: null,
  phoneNumber: "0910000000",
  whatsappNumber: null,
  bankId: null,
  bankNumber: "123",
  bankHolderName: null,
};

test("leaves an empty bank out, so the database's default (no bank) applies", () => {
  // 2026-12-08: p_bank_id "" failed with 22P02 invalid input syntax for type uuid
  const args = mergeContractorsArgs(base, "user-1");
  assert.equal("p_bank_id" in args, false);
});

test("treats an empty-string bank like no bank", () => {
  const args = mergeContractorsArgs({ ...base, bankId: "" }, "user-1");
  assert.equal("p_bank_id" in args, false);
});

test("sends a chosen bank", () => {
  const args = mergeContractorsArgs({ ...base, bankId: "bank-9" }, "user-1");
  assert.equal(args.p_bank_id, "bank-9");
});

test("sends the signed-in user and the two contractors", () => {
  const args = mergeContractorsArgs(base, "user-1");
  assert.equal(args.p_created_by, "user-1");
  assert.equal(args.p_survivor_id, "s-1");
  assert.equal(args.p_loser_id, "l-1");
  assert.equal(args.p_first_name, "مقاول تجريبي");
});

test("keeps the text fields as before (empty text for missing values)", () => {
  const args = mergeContractorsArgs(base, "user-1");
  assert.equal(args.p_last_name, "");
  assert.equal(args.p_email, "");
  assert.equal(args.p_phone_number, "0910000000");
  assert.equal(args.p_whatsapp_number, "");
  assert.equal(args.p_bank_number, "123");
  assert.equal(args.p_bank_holder_name, "");
});
