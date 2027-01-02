import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { readConfig } from "./config/runtime.js";
import Payment from "./models/payment.model.js";
import razorpay from "./services/razorpay.service.js";

async function checkCredentials() {
  if (!/^rzp_live_[A-Za-z0-9]+$/.test(process.env.RAZORPAY_KEY_ID ?? "") ||
      !process.env.RAZORPAY_KEY_SECRET) {
    console.error("Live preflight: a live key ID and API secret are required.");
    return false;
  }
  try {
    const receipt = "aceitcheck_" + randomUUID().replaceAll("-", "").slice(0, 24);
    const result = await razorpay.findOrders(receipt);
    if (!Array.isArray(result?.items) || result.items.length !== 0) throw new Error();
    console.log("Live preflight: authenticated Razorpay order lookup passed.");
    return true;
  } catch {
    console.error("Live preflight: authenticated Razorpay order lookup failed.");
    return false;
  }
}

async function checkDatabase(payment) {
  const client = new mongoose.mongo.MongoClient(process.env.MONGODB_URL, {
    serverSelectionTimeoutMS: 10_000,
  });
  try {
    const db = client.db();
    const expectedTarget = client.options.srvHost === "cluster0.dfbivwe.mongodb.net" && db.databaseName === "test";
    console.log(`Live preflight: approved MongoDB host/database ${expectedTarget ? "matches" : "does not match"}.`);
    if (!expectedTarget) return false;
    const hello = await db.command({ hello: 1 });
    const transactions = Boolean(hello.logicalSessionTimeoutMinutes != null &&
      (hello.setName || hello.msg === "isdbgrid"));
    const binding = await db.collection("payment_environment").findOne({ _id: "razorpay" });
    const state = !binding ? "missing" : binding.mode === payment.mode && binding.accountId === payment.accountId
      ? "matches" : "mismatch";
    const payments = db.collection(Payment.collection.name);
    const exists = (await db.listCollections({ name: payments.collectionName }, { nameOnly: true }).toArray()).length > 0;
    const indexes = exists ? await payments.indexes() : [];
    const managed = await payments.findOne({ requestId: { $type: "string" } }, { projection: { _id: 1 } });
    const required = Payment.schema.indexes().filter(([, options]) => options.unique);
    const present = required.filter(([keys]) => indexes.some(({ key, unique }) =>
      unique === true && JSON.stringify(key) === JSON.stringify(keys))).length;
    console.log(`Live preflight: MongoDB reachable; transaction topology ${transactions ? "supported" : "unsupported"}.`);
    console.log(`Live preflight: merchant binding ${state}; managed orders ${managed ? "present" : "absent"}.`);
    console.log(`Live preflight: ${present}/${required.length} required unique payment index key patterns present.`);
    return transactions && state === "matches";
  } finally {
    await client.close();
  }
}

async function main() {
  if (process.env.RAZORPAY_MODE !== "live" || process.env.RAZORPAY_CHECKOUT_ACCESS !== "closed") {
    console.error("Live preflight requires live mode and explicitly closed checkout.");
    return false;
  }
  const credentials = await checkCredentials();
  let config;
  try {
    config = readConfig();
  } catch {
    console.error("Live preflight: runtime configuration validation failed.");
    return false;
  }
  try {
    const database = await checkDatabase(config.payment);
    return credentials && database;
  } catch {
    console.error("Live preflight: MongoDB connectivity or inspection failed.");
    return false;
  }
}

if (!await main()) process.exitCode = 1;
