import { createHmac } from "node:crypto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { paymentHandlers } from "../controllers/payment.controller.js";
import { verifySignature } from "../services/payments.js";
import razorpay from "../services/razorpay.service.js";

test("checkout accepts a plan identifier and never takes a client-specified price or credit award", async () => {
  const handler = paymentHandlers().createOrder;
  const req = { body: { planId: "basic", amount: 1, credits: 500 }, get: () => "00000000-0000-0000-0000-000000000001" };
  await assert.rejects(handler(req, {}), { status: 400 });
  await assert.rejects(handler({ ...req, body: { planId: "free" } }, {}), { status: 400 });
});

test("receipt recovery checks a bounded provider time window and matches receipts exactly", async (t) => {
  const calls = [];
  const order = { id: "order_Match", receipt: "aceit_expected" };
  t.mock.method(globalThis, "fetch", async (url) => {
    const query = new URL(url).searchParams;
    calls.push(query);
    return Response.json({ items: query.has("receipt") ? [] : [
      { id: "order_Other", receipt: "other_aceit_expected" }, order,
    ] });
  });
  const started = new Date("2026-01-10T10:00:00Z");
  assert.deepEqual(await razorpay.findOrders(order.receipt, started), { items: [order] });
  assert.equal(calls[0].get("receipt"), order.receipt);
  assert.equal(calls[1].get("count"), "100");
  assert.equal(Number(calls[1].get("from")), started.getTime() / 1000 - 120);
  assert.equal(Number(calls[1].get("to")), started.getTime() / 1000 + 120);
});

test("webhook verification uses the exact raw event and rejects invalid signatures", async () => {
  const secret = "test-webhook-secret";
  const body = Buffer.from('{ "event": "payment.failed" }');
  const signature = createHmac("sha256", secret).update(body).digest("hex");
  assert.equal(verifySignature(body, signature, secret), true);
  assert.equal(verifySignature(Buffer.from('{"event":"payment.failed"}'), signature, secret), false);
  assert.equal(verifySignature(body, "invalid", secret), false);
  process.env.RAZORPAY_WEBHOOK_SECRET = secret;
  const handler = paymentHandlers().webhook;
  const response = { sendStatus(status) { assert.equal(status, 204); } };
  await handler({ body, get: () => signature }, response);
  await assert.rejects(handler({ body, get: () => "bad" }, response), { status: 400 });
});
