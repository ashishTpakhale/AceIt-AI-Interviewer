import assert from "node:assert/strict";
import { test } from "node:test";
import mongoose from "mongoose";
import connectDb, { MongoStartupError } from "../config/connectDb.js";
import User from "../models/user.model.js";
import Session from "../models/session.model.js";
import Payment from "../models/payment.model.js";
import Interview from "../models/interview.model.js";

const uri = "mongodb://127.0.0.1:27846/";
const sensitiveDetail = "fixture-password-and-cluster-host";
const replica = { setName: "fixture", logicalSessionTimeoutMinutes: 30 };

function assertDiagnostic(error, pattern) {
  assert.ok(error instanceof MongoStartupError);
  assert.match(error.message, pattern);
  assert.doesNotMatch(error.message, new RegExp(sensitiveDetail));
  assert.equal(error.cause, undefined);
  return true;
}

function mockTopology(t, command) {
  const originalDb = mongoose.connection.db;
  t.mock.method(mongoose, "connect", async () => {});
  mongoose.connection.db = { admin: () => ({ command }) };
  t.after(() => { mongoose.connection.db = originalDb; });
}

const connectionFailures = [
  ["invalid URI", { name: "MongoParseError" }, /connection URI is invalid/],
  ["invalid URI wrapped by the driver",
    { name: "MongoRuntimeError", cause: { code: "ERR_INVALID_URL", input: sensitiveDetail } },
    /connection URI is invalid/],
  ["failed authentication", { code: 18 }, /authentication failed/],
  ["Atlas failed authentication", { code: 8000, message: "bad auth: " + sensitiveDetail }, /authentication failed/],
  ["failed DNS lookup", { code: "ENOTFOUND" }, /DNS lookup failed/],
  ["server selection failure", { name: "MongooseServerSelectionError" }, /connection failed.*IP access list/],
];
for (const [label, details, pattern] of connectionFailures) {
  test("reports " + label + " without raw driver details", async (t) => {
    t.mock.method(mongoose, "connect", async () => { throw Object.assign(new Error(sensitiveDetail), details); });
    await assert.rejects(connectDb(uri), (error) => assertDiagnostic(error, pattern));
  });
}

test("distinguishes a rejected topology check from an unsupported topology", async (t) => {
  const command = t.mock.fn(async () => { throw new Error(sensitiveDetail); });
  mockTopology(t, command);
  await assert.rejects(connectDb(uri), (error) => assertDiagnostic(error, /topology check failed/));
  command.mock.mockImplementation(async () => ({ logicalSessionTimeoutMinutes: 30 }));
  await assert.rejects(connectDb(uri), (error) => assertDiagnostic(error, /must support multi-document transactions/));
});

test("distinguishes index permissions and duplicate values from connection failures", async (t) => {
  mockTopology(t, async () => replica);
  const index = t.mock.method(User, "init", async () => { throw Object.assign(new Error(sensitiveDetail), { code: 13 }); });
  for (const model of [Session, Payment, Interview]) t.mock.method(model, "init", async () => {});
  await assert.rejects(connectDb(uri), (error) => assertDiagnostic(error, /index setup was denied/));
  index.mock.mockImplementation(async () => { throw Object.assign(new Error(sensitiveDetail), { code: 11000 }); });
  await assert.rejects(connectDb(uri), (error) => assertDiagnostic(error, /index setup found duplicate values/));
});
