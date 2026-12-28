import { createHmac } from "node:crypto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { paymentHandlers } from "../controllers/payment.controller.js";
import { verifySignature } from "../services/payments.js";

test("checkout accepts a plan identifier and never takes a client-specified price or credit award", async () => {
  const handler = paymentHandlers().createOrder;
  const req = { body: { planId: "basic", amount: 1, credits: 500 }, get: () => "00000000-0000-0000-0000-000000000001" };
  await assert.rejects(handler(req, {}), { status: 400 });
  await assert.rejects(handler({ ...req, body: { planId: "free" } }, {}), { status: 400 });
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
