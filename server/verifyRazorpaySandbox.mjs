import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import razorpay from "./services/razorpay.service.js";

async function run() {
  const { RAZORPAY_KEY_ID: key, RAZORPAY_KEY_SECRET: secret, RAZORPAY_MODE: mode } = process.env;
  const options = process.argv.slice(2);
  if (options.some((option) => option !== "--unpaid-order")) throw new Error("Unknown sandbox probe option.");
  if (mode === "live" || !/^rzp_test_[A-Za-z0-9]+$/.test(key ?? "") || !secret) {
    throw new Error("Supply a Razorpay Test Mode key pair. This script refuses live credentials.");
  }
  const receipt = "aceitcheck_" + randomUUID().replaceAll("-", "").slice(0, 24);
  const initial = await razorpay.findOrders(receipt);
  assert(Array.isArray(initial.items) && initial.items.length === 0, "Unexpected result from sandbox receipt lookup.");
  console.log("Razorpay Test Mode credentials and order lookup verified.");
  if (!options.includes("--unpaid-order")) return;

  const order = await razorpay.createOrder({ amount: 3900, currency: "INR", receipt, partial_payment: false });
  assert(/^order_[A-Za-z0-9]+$/.test(order.id ?? ""), "Unexpected sandbox order ID.");
  const [fetched, attempts] = await Promise.all([
    razorpay.fetchOrder(order.id),
    razorpay.fetchOrderPayments(order.id),
  ]);
  let lookup;
  for (const wait of [0, 1_000, 2_000, 4_000, 8_000, 15_000]) {
    await delay(wait);
    lookup = await razorpay.findOrders(receipt, new Date(order.created_at * 1000));
    if (lookup.items?.length > 0) break;
  }
  assert(fetched.id === order.id && fetched.receipt === receipt && fetched.amount === 3900 &&
    fetched.currency === "INR" && fetched.status === "created" && fetched.amount_paid === 0 &&
    fetched.amount_due === 3900, "Unexpected sandbox order details.");
  assert(lookup.items?.length === 1 && lookup.items[0].id === order.id, "Sandbox receipt recovery did not find exactly one order.");
  assert(attempts.items?.length === 0, "The sandbox order should be unpaid.");
  console.log("Unpaid ₹39 sandbox order, receipt recovery, and empty payment list verified.");
}

run().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
