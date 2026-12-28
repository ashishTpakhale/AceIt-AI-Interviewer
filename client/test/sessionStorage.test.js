import assert from "node:assert/strict";
import { test } from "node:test";
import { interviewRequest, readSessionValue, writeSessionValue } from "../src/utils/sessionStorage.js";

test("reuses the same start key across refresh without storing the setup itself", async () => {
  const entries = new Map();
  const storage = {
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, value),
    removeItem: (key) => entries.delete(key),
  };
  const key = "account";
  const setup = '{"role":"Developer","projects":["Personal project"]}';
  const first = await interviewRequest(setup, key, storage);
  assert.equal(await interviewRequest(setup, key, storage), first);
  assert.equal(readSessionValue(key, storage).id, first);
  assert.doesNotMatch(entries.get(key), /Personal project/);
  assert.notEqual(await interviewRequest('{"role":"Other"}', key, storage), first);
  writeSessionValue(key, null, storage);
  assert.equal(readSessionValue(key, storage), null);
  assert.notEqual(await interviewRequest(setup, key, storage), first);
});
