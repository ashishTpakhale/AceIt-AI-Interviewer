import { createHmac, randomUUID } from "node:crypto";
import { once } from "node:events";
import assert from "node:assert/strict";
import { describe, before, after, test } from "node:test";
import mongoose from "mongoose";
import axios from "axios";
import Interview from "../models/interview.model.js";
import Payment from "../models/payment.model.js";
import User from "../models/user.model.js";
import Session from "../models/session.model.js";
import { createApp } from "../app.js";
import { createSessionToken } from "../config/token.js";
import { assertPaymentEnvironment } from "../config/paymentEnvironment.js";
import { findGoogleAccount } from "../services/accounts.js";
import { paymentHandlers } from "../controllers/payment.controller.js";
import { startInterview } from "../services/interviewCredits.js";
import { beginQuestion, completeInterview, recordAnswer } from "../services/interviewProgress.js";
import { interviewHistory } from "../services/interviewHistory.js";
import { generateInterviewQuestions } from "../services/interviewAi.js";
import { introductionQuestion } from "../services/interviewPlan.js";
import { fulfillPayment, offerRemaining, plans, provisionOrder, reserveOrder } from "../services/payments.js";
import fallback from "./fixtures/adaptiveQuestions.json" with { type: "json" };

const uri = process.env.TEST_MONGODB_URL;
const database = "aceit_test_" + randomUUID().replaceAll("-", "");
const questions = ["One", "Two", "Three", "Four", "Five"].map((number) =>
  ({ question: `Question ${number}?`, difficulty: "easy", timeLimit: 60 }));
const newUser = (credits = 100) => User.create({ email: `${randomUUID()}@gmail.com`, name: "Test", credits });
const historicalBasic = { ...plans[0], amount: 10_000 };
const newOrder = (userId) => reserveOrder(userId, randomUUID(), historicalBasic);
const remoteOrder = (order, status = "paid") => ({
  id: order.razorpayOrderId, amount: order.amountPaise, currency: order.currency,
  receipt: `aceit_${order._id}`, status, amount_paid: status === "paid" ? order.amountPaise : 0,
  amount_due: status === "paid" ? 0 : order.amountPaise,
});
const captured = (order) => ({
  id: "pay_Test", order_id: order.razorpayOrderId, status: "captured", amount: order.amountPaise,
  currency: order.currency, amount_refunded: 0, captured: true,
});

async function reversalCheckout({ credits = 100, paid = true } = {}) {
  const user = await newUser(credits);
  const order = await newOrder(user._id);
  order.razorpayOrderId = "order_" + order.id;
  await order.save();
  const payment = { ...captured(order), id: "pay_" + order.id, captured: true };
  if (paid) await fulfillPayment(order, payment);
  const handler = paymentHandlers({
    fetchPayment: async () => ({ ...payment }),
    fetchOrder: async (id) => remoteOrder(await Payment.findOne({ razorpayOrderId: id })),
  });
  const secret = "test-payment-reversals";
  process.env.RAZORPAY_WEBHOOK_SECRET = secret;
  async function deliver(event, entity, created_at = 1700000000, validSignature = true) {
    const key = event.startsWith("refund.") ? "refund" : event.startsWith("payment.dispute.") ? "dispute" : "payment";
    const body = Buffer.from(JSON.stringify({ event, created_at, payload: {
      [key]: { entity: { payment_id: payment.id, currency: payment.currency, ...entity } },
    } }));
    const signature = validSignature ? createHmac("sha256", secret).update(body).digest("hex") : "bad";
    await handler.webhook({ body, get: () => signature }, { sendStatus: (status) => assert.equal(status, 204) });
  }
  return { user, order, payment, deliver };
}

describe("isolated replica set", { skip: !uri && "Set TEST_MONGODB_URL to a disposable local replica set." }, () => {
  before(async () => {
    assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:\d+\/(?:\?replicaSet=[\w-]+)?$/);
    await mongoose.connect(uri, { dbName: database, serverSelectionTimeoutMS: 5000 });
    const { setName } = await mongoose.connection.db.admin().command({ hello: 1 });
    assert.ok(setName, "A replica set is required");
    await Promise.all([Interview.init(), Payment.init(), Session.init(), User.init()]);
  });
  after(async () => {
    if (mongoose.connection.name === database && mongoose.connection.readyState === 1) {
      await mongoose.connection.dropDatabase();
    }
    await mongoose.disconnect();
  });

  test("links a legacy UID concurrently without changing the account or credits", async () => {
    const user = await newUser(275);
    const claims = {
      uid: randomUUID(), email: user.email.toUpperCase(), email_verified: true, firebase: { sign_in_provider: "google.com" },
    };
    const linked = await Promise.all([findGoogleAccount(claims), findGoogleAccount(claims)]);
    for (const account of linked) {
      assert.equal(String(account._id), String(user._id));
      assert.equal(account.credits, 275);
    }
    assert.equal(await User.countDocuments({ firebaseUid: claims.uid }), 1);
  });

  test("binds an empty sandbox database and rejects a different merchant or mode", async () => {
    await assert.rejects(assertPaymentEnvironment({ mode: "live", accountId: "acc_One" }), /not bound/);
    await assertPaymentEnvironment({ mode: "test", accountId: "acc_One" });
    await assertPaymentEnvironment({ mode: "test", accountId: "acc_One" });
    await assert.rejects(assertPaymentEnvironment({ mode: "live", accountId: "acc_One" }), /does not match/);
    await assert.rejects(assertPaymentEnvironment({ mode: "test", accountId: "acc_Two" }), /does not match/);
  });

  test("reserves at most three offer slots and treats retries and refunds as the original purchase", async () => {
    const user = await newUser();
    const offer = plans.find(({ id }) => id === "offer");
    let first;
    assert.equal(await offerRemaining(user._id), 3);
    for (let index = 0; index < 3; index++) {
      const requests = Array.from({ length: 6 }, () => randomUUID());
      const attempts = await Promise.allSettled(requests.map((key) => reserveOrder(user._id, key, offer)));
      const winners = attempts.filter(({ status }) => status === "fulfilled");
      assert.equal(winners.length, 1);
      const order = winners[0].value;
      assert.equal(order.amountPaise, 3900);
      assert.equal(order.credits, 50);
      assert.equal(order.offerSlot, index + 1);
      assert.equal(await offerRemaining(user._id), 3 - index);
      assert.equal((await reserveOrder(user._id, order.requestId, offer)).id, order.id);
      order.razorpayOrderId = "order_" + order.id;
      await order.save();
      const payment = { ...captured(order), id: "pay_" + order.id };
      await Promise.all([fulfillPayment(order, payment), fulfillPayment(order, payment)]);
      if (!first) first = { order, payment };
    }
    assert.equal(await offerRemaining(user._id), 0);
    assert.equal((await User.findById(user._id)).credits, 250);
    await assert.rejects(reserveOrder(user._id, randomUUID(), offer), { status: 409 });
    const { order, payment } = first;
    const event = Buffer.from(JSON.stringify({ event: "refund.processed", payload: {
      refund: { entity: { id: "rfnd_OfferFull", payment_id: payment.id, status: "processed", currency: "INR", amount: 3900 } },
    } }));
    process.env.RAZORPAY_WEBHOOK_SECRET = "test-offer-refund-signing-secret";
    const signature = createHmac("sha256", process.env.RAZORPAY_WEBHOOK_SECRET).update(event).digest("hex");
    const provider = { fetchPayment: async () => ({ ...payment, status: "refunded", amount_refunded: 3900 }) };
    await paymentHandlers(provider).webhook({ body: event, get: () => signature }, { sendStatus: (value) => assert.equal(value, 204) });
    assert.equal(await offerRemaining(user._id), 0);
    assert.equal((await User.findById(user._id)).credits, 200);
    assert.equal((await Payment.findById(order.id)).offerSlot, 1);
    await assert.rejects(reserveOrder(user._id, randomUUID(), offer), { status: 409 });
    assert.equal((await reserveOrder((await newUser())._id, randomUUID(), offer)).offerSlot, 1);
  });

  test("recovers a lost order response using the same receipt and rejects a competing checkout", async () => {
    const user = await newUser();
    const currentOrder = () => reserveOrder(user._id, randomUUID(), plans[0]);
    const order = await currentOrder();
    assert.equal(order.active, true);
    await assert.rejects(currentOrder(), { status: 409 });
    let remote;
    let creations = 0;
    let visible = false;
    const provider = {
      findOrders: async (_receipt, attemptedAt) => {
        if (creations > 0) assert(attemptedAt instanceof Date);
        return { items: visible ? [remote] : [] };
      },
      async createOrder(details) {
        creations++;
        remote = { id: "order_Recovered", ...details };
        throw new Error("Response lost");
      },
    };
    await assert.rejects(provisionOrder(order, provider), /Response lost/);
    await assert.rejects(provisionOrder(order, provider), { status: 409 });
    assert.equal(creations, 1);
    visible = true;
    const recovered = await provisionOrder(order, provider);
    assert.equal(recovered.razorpayOrderId, "order_Recovered");
    assert.equal(creations, 1);
  });

  test("binds a checkout request ID to a single plan during concurrent requests", async () => {
    const user = await newUser();
    const requestId = randomUUID();
    const outcomes = await Promise.allSettled(plans.map((plan) => reserveOrder(user._id, requestId, plan)));
    const winner = outcomes.findIndex(({ status }) => status === "fulfilled");
    assert.notEqual(winner, -1);
    assert.equal(outcomes[winner].value.planId, plans[winner].id);
    for (const outcome of outcomes.filter((_, index) => index !== winner)) {
      assert.equal(outcome.status, "rejected");
      assert.equal(outcome.reason.status, 409);
    }
    assert.equal(await Payment.countDocuments({ userId: user._id, requestId }), 1);
  });

  test("rejects wrong ownership and captured details and credits concurrent checkout and webhook only once", async () => {
    const user = await newUser();
    const stranger = await newUser();
    const order = await newOrder(user._id);
    order.razorpayOrderId = "order_Test";
    await order.save();
    const payment = captured(order);
    await assert.rejects(fulfillPayment(order, { ...payment, amount: 0 }), { status: 409 });
    await assert.rejects(fulfillPayment(order, { ...payment, currency: "USD" }), { status: 409 });
    await assert.rejects(fulfillPayment(order, { ...payment, status: "authorized" }), { status: 409 });
    assert.equal((await User.findById(user._id)).credits, 100);

    const handler = paymentHandlers({ fetchPayment: async () => payment, fetchOrder: async () => remoteOrder(order) });
    process.env.RAZORPAY_KEY_SECRET = "test-payment-secret";
    process.env.RAZORPAY_WEBHOOK_SECRET = "test-payment-webhook";
    const sign = (content, secret) => createHmac("sha256", secret).update(content).digest("hex");
    const body = {
      razorpay_order_id: order.razorpayOrderId, razorpay_payment_id: payment.id,
      razorpay_signature: sign(`${order.razorpayOrderId}|${payment.id}`, process.env.RAZORPAY_KEY_SECRET),
    };
    await assert.rejects(handler.verifyPayment({ userId: stranger._id, body }, {}), { status: 404 });
    await assert.rejects(handler.verifyPayment({ userId: user._id, body: { ...body, razorpay_signature: "bad" } }, {}), { status: 400 });
    const event = Buffer.from(JSON.stringify({ event: "payment.captured", payload: { payment: { entity: payment } } }));
    const webhook = { body: event, get: () => sign(event, process.env.RAZORPAY_WEBHOOK_SECRET) };
    await Promise.all([
      handler.verifyPayment({ userId: user._id, body }, { status: (status) => { assert.equal(status, 200); return { json: (result) => assert.equal(result.user.credits, 250) }; } }),
      handler.webhook(webhook, { sendStatus: (status) => assert.equal(status, 204) }),
    ]);
    await handler.webhook(webhook, { sendStatus: (status) => assert.equal(status, 204) });
    assert.equal((await User.findById(user._id)).credits, 250);
    assert.equal((await Payment.findById(order._id)).active, false);
  });

  test("the payment HTTP routes enforce origin and ownership and recover refunded captures once", async (t) => {
    const [owner, stranger] = await Promise.all([newUser(), newUser()]);
    process.env.JWT_SECRET = "test-only-local-payment-http-session-key";
    const tokenFor = async (user) => {
      const { id, token, expiresAt } = createSessionToken(user._id);
      await Session.create({ _id: id, userId: user._id, expiresAt });
      return "token=" + token;
    };
    const [cookie, wrongCookie] = await Promise.all([tokenFor(owner), tokenFor(stranger)]);
    const order = await newOrder(owner._id);
    order.razorpayOrderId = "order_" + order.id;
    await order.save();
    let providerPayment = { ...captured(order), id: "pay_" + order.id, status: "failed", captured: false };
    let providerOrder = remoteOrder(order, "attempted");
    let refunds = [];
    const provider = {
      fetchOrder: async () => providerOrder,
      fetchOrderPayments: async () => ({ items: [providerPayment] }),
      fetchRefunds: async () => ({ items: refunds }),
    };
    const origin = "https://example.test";
    const app = createApp({ origin, payment: { keyId: "rzp_test_Local123", accountId: "acc_Local123" } }, () => true, undefined, provider);
    const server = app.listen(0, "127.0.0.1");
    t.after(() => server.close());
    await once(server, "listening");
    const request = (path, body, session = cookie, source = origin, requestId = order.requestId) =>
      fetch(`http://127.0.0.1:${server.address().port}/api/payment/${path}`, {
        method: body ? "POST" : "GET",
        headers: { Cookie: session, Origin: source, "Content-Type": "application/json", "Idempotency-Key": requestId },
        body: body ? JSON.stringify(body) : undefined,
      });
    const recovery = { requestId: order.requestId };
    const closed = paymentHandlers(provider, { mode: "live" });
    const pilot = paymentHandlers(provider, { mode: "live", checkout: "pilot", pilotUserId: owner.id });
    const checkoutRequest = { userId: owner.id, body: { planId: "basic" }, get: () => order.requestId };
    await assert.rejects(closed.createOrder(checkoutRequest, {}), { status: 403 });
    await assert.rejects(closed.recoverOrder({ userId: owner.id, body: recovery }, {}), { status: 403 });
    await assert.rejects(pilot.createOrder(checkoutRequest, {}), { status: 403 });
    await assert.rejects(pilot.createOrder({
      ...checkoutRequest, userId: stranger.id, body: { planId: "offer" },
    }, {}), { status: 403 });
    assert.equal((await request("pending", null, "")).status, 401);
    assert.equal((await request("recover", recovery, cookie, "https://foreign.test")).status, 403);
    assert.equal((await request("recover", recovery, wrongCookie)).status, 404);
    assert.equal((await request("order", { planId: "basic", credits: 999 })).status, 400);
    assert.deepEqual((await (await request("plans")).json()).map(({ amount, credits }) => [amount, credits]),
      [[9900, 150], [49900, 650], [3900, 50]]);
    const obsolete = await request("order", { planId: "basic" });
    assert.equal(obsolete.status, 409);
    assert.equal((await obsolete.json()).keyId, undefined);

    providerPayment = { ...providerPayment, status: "authorized" };
    assert.equal((await (await request("recover", recovery)).json()).stage, "awaiting_capture");
    providerPayment = { ...providerPayment, status: "captured", captured: true, amount_refunded: 4000 };
    providerOrder = { ...remoteOrder(order), currency: "USD" };
    assert.equal((await request("recover", recovery)).status, 502);
    assert.equal((await User.findById(owner._id)).credits, 100);
    providerOrder = remoteOrder(order);
    refunds = [{ id: "rfnd_Missing", amount: 4000, currency: "INR", payment_id: providerPayment.id, status: "pending" }];
    assert.equal((await (await request("recover", recovery)).json()).stage, "reconciling");
    assert.equal((await User.findById(owner._id)).credits, 100);

    refunds = [{ ...refunds[0], status: "processed" }];
    const results = await Promise.all([request("recover", recovery), request("recover", recovery)]);
    for (const result of results) {
      assert.equal(result.status, 200);
      assert.equal((await result.json()).user.credits, 190);
    }
    assert.equal((await User.findById(owner._id)).credits, 190);
    assert.equal((await User.findById(stranger._id)).credits, 100);
    assert.equal((await Payment.findById(order._id)).refunds.length, 1);
    await closed.recoverOrder({ userId: owner.id, body: recovery }, {
      json: (result) => assert.equal(result.user.credits, 190),
    });

    const limited = await Promise.all(Array.from({ length: 12 }, () => request("recover", recovery)));
    assert(limited.some(({ status }) => status === 429));
  });

  test("replaces only obsolete quotes that never reached the provider", async () => {
    const [owner, legacyOwner] = await Promise.all([newUser(), newUser()]);
    const obsolete = await newOrder(owner._id);
    const legacy = await Payment.create({
      userId: legacyOwner._id, requestId: randomUUID(), planId: "basic",
      amountPaise: 10000, currency: "INR", credits: 150, active: true,
    });
    const replacement = await reserveOrder(owner._id, randomUUID(), plans[0]);
    assert.equal(replacement.amountPaise, 9900);
    const retired = await Payment.findById(obsolete._id);
    assert.equal(retired.active, false);
    assert.equal(retired.amountPaise, 10000);
    await assert.rejects(reserveOrder(legacyOwner._id, randomUUID(), plans[0]), { status: 409 });
    assert.equal((await Payment.findById(legacy._id)).active, true);

    const handler = paymentHandlers({
      findOrders: async () => ({ items: [] }),
      createOrder: async () => assert.fail("Legacy recovery must not create an order"),
    });
    await assert.rejects(handler.recoverOrder({
      userId: legacyOwner.id, body: { requestId: legacy.requestId },
    }, {}), { status: 409 });
    assert.equal((await User.findById(legacyOwner._id)).credits, 100);
  });

  test("allows one idempotent pilot order without consuming the remaining public offer slots", async () => {
    const [owner, other] = await Promise.all([newUser(), newUser()]);
    const offer = plans.find(({ id }) => id === "offer");
    const requestId = randomUUID();
    const [first, replay] = await Promise.all([
      reserveOrder(owner._id, requestId, offer, { pilot: true }),
      reserveOrder(owner._id, requestId, offer, { pilot: true }),
    ]);
    assert.equal(first.id, replay.id);
    assert.equal(first.pilot, true);
    await assert.rejects(reserveOrder(other._id, randomUUID(), offer, { pilot: true }), { status: 409 });
    first.razorpayOrderId = "order_Pilot";
    await first.save();
    await fulfillPayment(first, { ...captured(first), id: "pay_Pilot" });
    assert.equal((await User.findById(owner._id)).credits, 150);
    assert.equal((await reserveOrder(owner._id, requestId, offer, { pilot: true })).status, "paid");
    await assert.rejects(reserveOrder(owner._id, randomUUID(), offer, { pilot: true }), { status: 409 });
    const next = await reserveOrder(owner._id, randomUUID(), offer);
    assert.equal(next.offerSlot, 2);
    assert.equal(await offerRemaining(owner._id), 2);
  });

  test("rolls back payment state when the associated account is missing", async () => {
    const order = await newOrder(new mongoose.Types.ObjectId());
    order.razorpayOrderId = "order_Missing";
    await order.save();
    await assert.rejects(fulfillPayment(order, { ...captured(order), id: "pay_Missing" }), { status: 409 });
    const unchanged = await Payment.findById(order._id);
    assert.equal(unchanged.status, "created");
    assert.equal(unchanged.razorpayPaymentId, undefined);
  });

  test("applies concurrent partial refunds once per refund ID and rounds the cumulative amount", async () => {
    const { user, order, payment, deliver } = await reversalCheckout();
    payment.amount_refunded = 100;
    const first = { id: "rfnd_First", status: "processed", amount: 50 };
    const second = { id: "rfnd_Second", status: "processed", amount: 50 };
    await Promise.all([
      deliver("refund.processed", first),
      deliver("refund.processed", second),
      deliver("refund.processed", first, 1700000001),
    ]);
    let current = await Payment.findById(order._id);
    assert.deepEqual(current.refunds.map(({ id }) => id).sort(), ["rfnd_First", "rfnd_Second"]);
    assert.equal(current.revokedCredits, 1);
    assert.equal((await User.findById(user._id)).credits, 249);

    await deliver("refund.created", { ...first, status: "pending" });
    await deliver("refund.failed", { ...first, status: "failed" });
    assert.equal((await User.findById(user._id)).credits, 249);

    Object.assign(payment, { status: "refunded", amount_refunded: 10_000 });
    await deliver("refund.processed", { id: "rfnd_Remainder", status: "processed", amount: 9900 });
    current = await Payment.findById(order._id);
    assert.equal(current.status, "paid");
    assert.equal(current.active, false);
    assert.equal(current.revokedCredits, 150);
    assert.equal((await User.findById(user._id)).credits, 100);
  });

  test("uses the signed dispute deduction and preserves a partial win against concurrent and delayed events", async () => {
    const { user, order, deliver } = await reversalCheckout();
    const dispute = { id: "disp_Partial", amount: 4000, status: "open", amount_deducted: 4000 };
    await deliver("payment.dispute.created", dispute, 10);
    assert.equal((await User.findById(user._id)).credits, 190);
    const underReview = { ...dispute, status: "under_review" };
    await deliver("payment.dispute.under_review", underReview, 11);
    const won = { ...dispute, status: "won", amount_deducted: 1000 };
    await Promise.all([
      deliver("payment.dispute.won", won, 12),
      deliver("payment.dispute.action_required", dispute, 12),
      deliver("payment.dispute.won", won, 12),
    ]);
    await deliver("payment.dispute.under_review", underReview, 11);
    const current = await Payment.findById(order._id);
    assert.equal(current.disputes.length, 1);
    assert.equal(current.disputes[0].amountPaise, 1000);
    assert.equal(current.revokedCredits, 15);
    assert.equal((await User.findById(user._id)).credits, 235);

    const closed = { ...dispute, id: "disp_Closed" };
    await deliver("payment.dispute.closed", { ...closed, status: "closed", amount_deducted: 0 }, 14);
    await deliver("payment.dispute.created", closed, 13);
    assert.equal((await User.findById(user._id)).credits, 235);
  });

  test("caps combined refunds and disputes and waits for the refund before releasing a dispute deduction", async () => {
    const { user, order, payment, deliver } = await reversalCheckout();
    const lost = { id: "disp_Lost", amount: 10_000, status: "lost", amount_deducted: 10_000 };
    const open = { id: "disp_Open", amount: 4000, status: "open", amount_deducted: 4000 };
    await deliver("payment.dispute.lost", lost, 10);
    await deliver("payment.dispute.created", open, 11);
    assert.equal((await User.findById(user._id)).credits, 100);
    payment.amount_refunded = 4000;
    await deliver("payment.dispute.closed", { ...open, status: "closed", amount_deducted: 0 }, 12);
    await deliver("refund.processed", { id: "rfnd_Overlap", status: "processed", amount: 4000 }, 13);
    assert.equal((await Payment.findById(order._id)).revokedCredits, 150);
    assert.equal((await User.findById(user._id)).credits, 100);

    const other = await reversalCheckout();
    await other.deliver("payment.dispute.created", open, 11);
    other.payment.amount_refunded = 4000;
    await other.deliver("payment.dispute.closed", { ...open, status: "closed", amount_deducted: 0 }, 12);
    assert.equal((await User.findById(other.user._id)).credits, 190);
    await other.deliver("refund.processed", { id: "rfnd_Overlap", status: "processed", amount: 4000 }, 13);
    assert.equal((await User.findById(other.user._id)).credits, 190);
  });

  test("books only net credits when partial refunds arrive before capture, even out of order", async () => {
    const { user, order, payment, deliver } = await reversalCheckout({ paid: false });
    payment.amount_refunded = 4000;
    await deliver("refund.processed", { id: "rfnd_Later", status: "processed", amount: 1000 }, 11);
    assert.equal((await Payment.findById(order._id)).status, "created");
    assert.equal((await User.findById(user._id)).credits, 100);
    await assert.rejects(fulfillPayment(order, { ...payment, amount_refunded: 0 }), { status: 409 });
    await deliver("refund.processed", { id: "rfnd_Earlier", status: "processed", amount: 3000 }, 10);
    await deliver("payment.captured", payment);
    assert.equal((await Payment.findById(order._id)).active, false);
    assert.equal((await User.findById(user._id)).credits, 190);
  });

  test("recovers checkout when the remaining pending refund fails", async () => {
    const { user, order, payment, deliver } = await reversalCheckout({ paid: false });
    payment.amount_refunded = 4000;
    await deliver("refund.processed", { id: "rfnd_Done", status: "processed", amount: 1000 });
    assert.equal((await User.findById(user._id)).credits, 100);
    payment.amount_refunded = 1000;
    await deliver("refund.failed", { id: "rfnd_Failed", status: "failed", amount: 3000 });
    assert.equal((await Payment.findById(order._id)).status, "paid");
    assert.equal((await User.findById(user._id)).credits, 235);
  });

  test("does not book a refunded authorization and a full pre-capture reversal cannot award credits", async () => {
    const { user, order, payment, deliver } = await reversalCheckout({ paid: false });
    const refund = { id: "rfnd_Full", status: "processed", amount: 10_000 };
    Object.assign(payment, { status: "authorized", amount_refunded: 0, captured: false });
    await assert.rejects(deliver("refund.processed", refund), { status: 409 });
    Object.assign(payment, { status: "refunded", amount_refunded: 10_000 });
    await deliver("refund.processed", refund);
    assert.equal((await Payment.findById(order._id)).razorpayPaymentId, undefined);
    payment.captured = true;
    await Promise.all([
      deliver("refund.processed", refund),
      fulfillPayment(order, { ...payment, status: "captured", amount_refunded: 0 }),
    ]);
    await deliver("order.paid", payment);
    const current = await Payment.findById(order._id);
    assert.equal(current.active, false);
    assert.equal(current.revokedCredits, 150);
    assert.equal((await User.findById(user._id)).credits, 100);
  });

  test("carries spent credits as debt, blocks new interview spending and repays debt with purchases", async () => {
    const { user, order, payment, deliver } = await reversalCheckout({ credits: 0 });
    const interviews = [];
    for (let index = 0; index < 3; index++) {
      interviews.push(await startInterview({
        userId: user._id, requestId: randomUUID(), role: "Developer", experience: "2", mode: "HR",
        generate: async () => questions,
      }));
    }
    Object.assign(payment, { status: "refunded", amount_refunded: 10_000 });
    const refund = { id: "rfnd_Spent", status: "processed", amount: 10_000 };
    const next = await newOrder(user._id);
    next.razorpayOrderId = "order_" + next.id;
    await next.save();
    await Promise.all([
      deliver("refund.processed", refund),
      fulfillPayment(next, { ...captured(next), id: "pay_" + next.id }),
      deliver("refund.processed", refund),
    ]);
    const account = await User.findById(user._id);
    assert.equal(account.credits, 0);
    assert.equal(account.creditDebt, 0);
    assert.equal((await Payment.findById(order._id)).revokedCredits, 150);
    assert.equal(await Interview.countDocuments({ _id: { $in: interviews.map(({ interviewId }) => interviewId) } }), 3);

    const nextPayment = { ...captured(next), id: "pay_" + next.id, amount_refunded: 4000 };
    Object.assign(payment, nextPayment);
    await deliver("refund.processed", { id: "rfnd_Next", status: "processed", amount: 4000 });
    assert.equal((await User.findById(user._id)).creditDebt, 60);
    assert.ok((await Payment.findById(next._id)).reconciliationRequiredAt instanceof Date);
    await assert.rejects(startInterview({
      userId: user._id, requestId: randomUUID(), role: "Developer", experience: "2", mode: "HR",
      generate: async () => assert.fail("No spendable credits"),
    }), { status: 409 });

    const refill = await newOrder(user._id);
    refill.razorpayOrderId = "order_" + refill.id;
    await refill.save();
    const reloaded = await fulfillPayment(refill, { ...captured(refill), id: "pay_" + refill.id });
    assert.equal(reloaded.creditDebt, 0);
    assert.equal(reloaded.credits, 90);
  });

  test("restores a won dispute from credit debt before restoring spendable credits", async () => {
    const { user, deliver } = await reversalCheckout({ credits: 0 });
    await startInterview({
      userId: user._id, requestId: randomUUID(), role: "Developer", experience: "2", mode: "HR",
      generate: async () => questions,
    });
    const dispute = { id: "disp_Won", amount: 10_000, status: "open", amount_deducted: 10_000 };
    await deliver("payment.dispute.created", dispute, 10);
    let account = await User.findById(user._id);
    assert.equal(account.credits, 0);
    assert.equal(account.creditDebt, 50);
    await deliver("payment.dispute.won", { ...dispute, status: "won", amount_deducted: 0 }, 11);
    account = await User.findById(user._id);
    assert.equal(account.creditDebt, 0);
    assert.equal(account.credits, 100);
  });

  test("rejects untrusted or mismatched reversals and changes only the booked payment owner", async () => {
    const { user, order, payment, deliver } = await reversalCheckout();
    const stranger = await newUser();
    const refund = { id: "rfnd_Valid", status: "processed", amount: 1000 };
    payment.amount_refunded = 1000;
    await assert.rejects(deliver("refund.processed", refund, undefined, false), { status: 400 });
    await assert.rejects(deliver("refund.processed", { ...refund, amount: -1 }), { status: 400 });
    await assert.rejects(deliver("refund.processed", { ...refund, currency: "USD" }), { status: 409 });
    await assert.rejects(deliver("refund.processed", { ...refund, payment_id: "pay_Unknown" }), { status: 502 });
    payment.order_id = null;
    await deliver("refund.processed", refund);
    payment.order_id = "invalid";
    await assert.rejects(deliver("refund.processed", refund), { status: 502 });
    payment.order_id = order.razorpayOrderId;
    payment.id = "pay_OtherAttempt";
    await deliver("refund.processed", refund);
    assert.equal((await User.findById(user._id)).credits, 250);
    payment.id = "pay_" + order.id;
    await deliver("refund.processed", refund);
    assert.equal((await User.findById(user._id)).credits, 235);
    assert.equal((await User.findById(stranger._id)).credits, 100);
  });

  test("keeps undocumented legacy credit awards out of automatic reconciliation", async () => {
    const { user, order, payment, deliver } = await reversalCheckout();
    await Payment.collection.updateOne({ _id: order._id }, { $unset: { requestId: "" } });
    payment.amount_refunded = 1000;
    await deliver("refund.processed", { id: "rfnd_Legacy", status: "processed", amount: 1000 });
    assert.equal((await Payment.findById(order._id)).refunds.length, 0);
    assert.equal((await User.findById(user._id)).credits, 250);
  });

  test("rolls back a reversal when the account is missing and reconciles it on retry", async () => {
    const { user, order, payment, deliver } = await reversalCheckout();
    await User.deleteOne({ _id: user._id });
    payment.amount_refunded = 1000;
    const refund = { id: "rfnd_Retry", status: "processed", amount: 1000 };
    await assert.rejects(deliver("refund.processed", refund), { status: 409 });
    assert.equal((await Payment.findById(order._id)).refunds.length, 0);
    await User.create({ _id: user._id, name: user.name, email: user.email, credits: 250 });
    await deliver("refund.processed", refund);
    assert.equal((await User.findById(user._id)).credits, 235);
  });

  test("serializes interview debits and reuses the result after a lost response", async () => {
    const user = await newUser(50);
    let generation = 0;
    const first = {
      userId: user._id, requestId: randomUUID(), role: "Developer", experience: "2", mode: "HR",
      generate: async () => { generation++; return questions; },
    };
    const outcomes = await Promise.allSettled([startInterview(first), startInterview({ ...first, requestId: randomUUID() })]);
    assert.equal(outcomes.filter(({ status }) => status === "fulfilled").length, 1);
    for (const outcome of outcomes) {
      if (outcome.status === "rejected") assert.equal(outcome.reason.status, 409);
    }
    assert.equal((await User.findById(user._id)).credits, 0);
    const completed = await Interview.findOne({ userId: user._id, generationState: "ready" });
    const beforeRetry = generation;
    const retry = await startInterview({ ...first, requestId: completed.requestId });
    assert.equal(String(retry.interviewId), String(completed._id));
    assert.equal(generation, beforeRetry);
  });

  test("does not debit on generation failure and releases the request for recovery", async () => {
    const user = await newUser();
    const request = { userId: user._id, requestId: randomUUID(), role: "Developer", experience: "2", mode: "HR" };
    await assert.rejects(startInterview({ ...request, generate: async () => { throw new Error("AI unavailable"); } }), /AI unavailable/);
    assert.equal((await User.findById(user._id)).credits, 100);
    const result = await startInterview({ ...request, generate: async () => questions });
    assert.equal(result.creditsLeft, 50);
  });

  test("sets one server deadline, grades answers once, and recovers after a grading failure", async () => {
    const user = await newUser();
    const request = { userId: user._id, requestId: randomUUID(), role: "Developer", experience: "2", mode: "HR" };
    const { interviewId, question } = await startInterview({ ...request, generate: async () => questions.slice(0, 2) });
    assert.equal(question, null);
    await assert.rejects(beginQuestion(interviewId.toString(), user._id, 1), { status: 409 });
    await assert.rejects(completeInterview(interviewId.toString(), user._id), { status: 409 });
    const [first, restarted] = await Promise.all([
      beginQuestion(interviewId.toString(), user._id, 0), beginQuestion(interviewId.toString(), user._id, 0),
    ]);
    assert.equal(first.question.deadline.toISOString(), restarted.question.deadline.toISOString());
    assert.equal(first.question.deadline - first.question.answerOpensAt, 60_000);
    const answer = { interviewId: interviewId.toString(), userId: user._id, questionIndex: 0, answer: "Original answer" };
    await assert.rejects(recordAnswer(answer, async () => { throw new Error("AI unavailable"); }), /AI unavailable/);
    const recovery = await beginQuestion(interviewId.toString(), user._id, 0);
    assert.equal(recovery.question.awaitingFeedback, true);
    await Interview.updateOne({ _id: interviewId }, { $set: { "questions.0.startedAt": new Date(0) } });
    const entered = Promise.withResolvers();
    const release = Promise.withResolvers();
    const evaluation = recordAnswer({ ...answer, answer: "Replacement" }, async (questionText, text) => {
      try {
        assert.equal(questionText, first.question.question);
        assert.equal(text, "Original answer");
      } finally {
        entered.resolve();
      }
      await release.promise;
      return { confidence: 7, communication: 7, correctness: 7, score: 7, feedback: "Well explained." };
    });
    await entered.promise;
    try {
      await assert.rejects(recordAnswer(answer, async () => assert.fail("Already grading")), { status: 409 });
    } finally {
      release.resolve();
    }
    assert.equal((await evaluation).progress.index, 1);
    assert.equal((await recordAnswer(answer, async () => assert.fail("Already graded"))).feedback, "Well explained.");

    await beginQuestion(interviewId.toString(), user._id, 1);
    await Interview.updateOne({ _id: interviewId }, { $set: { "questions.1.startedAt": new Date(0) } });
    const late = await recordAnswer({ ...answer, questionIndex: 1 }, async () => assert.fail("Server deadline passed"));
    assert.match(late.feedback, /Time limit exceeded/);
    const report = await completeInterview(interviewId.toString(), user._id);
    assert.equal(report.finalScore, 3.5);
    assert.deepEqual(report, await completeInterview(interviewId.toString(), user._id));
    assert.equal(report.questionWiseScore[0].answer, undefined);
  });

  test("HTTP interview flow keeps history, answer, finish and report scoped to the session owner", async (t) => {
    const [owner, stranger] = await Promise.all([newUser(), newUser()]);
    process.env.JWT_SECRET = "test-only-local-http-session-signing-secret";
    const tokenFor = async (user) => {
      const { id, token, expiresAt } = createSessionToken(user._id);
      await Session.create({ _id: id, userId: user._id, expiresAt });
      return "token=" + token;
    };
    const [ownerCookie, strangerCookie] = await Promise.all([tokenFor(owner), tokenFor(stranger)]);
    const { interviewId } = await startInterview({
      userId: owner._id, requestId: randomUUID(), role: "Developer", experience: "2", mode: "HR",
      generate: async () => [questions[0]],
    });
    const origin = "https://example.test";
    const server = createApp({ origin }, () => true).listen(0, "127.0.0.1");
    t.after(() => server.close());
    await once(server, "listening");
    const request = (path, cookie, body) => fetch(`http://127.0.0.1:${server.address().port}/api/interview/${path}`, {
      method: body ? "POST" : "GET",
      headers: { Cookie: cookie, Origin: origin, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    const answer = { interviewId, questionIndex: 0, answer: "" };
    assert.equal((await request(`session/${interviewId}`, strangerCookie)).status, 404);
    assert.equal((await request("submit-answer", strangerCookie, answer)).status, 404);
    assert.equal((await request("finish", strangerCookie, { interviewId })).status, 404);
    assert.equal((await request(`report/${interviewId}`, strangerCookie)).status, 404);
    assert.deepEqual(await (await request("get-interview", strangerCookie)).json(), []);
    assert.equal((await request(`report/${interviewId}`, ownerCookie)).status, 409);
    assert.equal((await request("question/start", ownerCookie, { interviewId, questionIndex: 0 })).status, 200);
    assert.equal((await request("submit-answer", ownerCookie, answer)).status, 200);
    assert.equal((await request("finish", ownerCookie, { interviewId })).status, 200);
    const report = await (await request(`report/${interviewId}`, ownerCookie)).json();
    assert.equal(report.finalScore, 0);
    assert.equal(report.questionWiseScore[0].question, questions[0].question);
    assert.equal(report.questionWiseScore[0].answer, undefined);
  });

  test("creates and completes a ten-question HTTP interview with atomic, recoverable follow-ups", async (t) => {
    const [owner, other] = await Promise.all([newUser(), newUser()]);
    const projects = [{ name: "Inventory service", techStack: ["PostgreSQL"], contribution: "Tuned inventory queries." }];
    const setup = { role: "Developer", experience: "2 years", mode: "Technical", projects, skills: ["SQL"] };
    const introduction = "I tuned PostgreSQL indexes for inventory lookups.";
    const followUp = "What changed in the inventory lookups after you tuned the PostgreSQL indexes?";
    const grade = { confidence: 8, communication: 7, correctness: 9, feedback: "Clear example." };
    const adapter = axios.defaults.adapter;
    const entered = Promise.withResolvers();
    const release = Promise.withResolvers();
    let calls = 0;
    let introductionCalls = 0;
    const env = Object.fromEntries(["SARVAM_API_KEY", "OPENROUTER_API_KEY", "JWT_SECRET"].map((name) => [name, process.env[name]]));
    t.after(() => {
      axios.defaults.adapter = adapter;
      for (const [name, value] of Object.entries(env)) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    });
    process.env.SARVAM_API_KEY = "";
    process.env.OPENROUTER_API_KEY = "mock-adaptive-interview-provider";
    process.env.JWT_SECRET = "test-only-local-adaptive-session-signing";

    axios.defaults.adapter = async (config) => {
      calls++;
      const { messages } = JSON.parse(config.data);
      const prompt = JSON.parse(messages[1].content);
      let result = grade;
      if (prompt.slots) {
        assert.equal(prompt.slots.length, 9);
        assert.deepEqual(prompt.candidate.projects, projects);
        result = { questions: fallback };
      } else if (prompt.question === introductionQuestion) {
        assert.equal(prompt.answer, introduction);
        if (++introductionCalls === 1) throw new Error("Transient AI error");
        entered.resolve();
        await release.promise;
        result = JSON.stringify(grade) + "\n" + JSON.stringify({
          nextQuestion: followUp, nextQuestionEvidence: "PostgreSQL indexes",
        });
      } else if (prompt.question === followUp) {
        assert.equal(prompt.interview.introduction, introduction);
        result = { ...grade, nextQuestion: fallback[1].toUpperCase(), nextQuestionEvidence: "Inventory service" };
      } else if (prompt.question === fallback[1]) {
        assert.match(messages[0].content, /complete grade JSON object on the first line/);
        result = JSON.stringify(grade) + '\n{"nextQuestion":"What changed';
      } else {
        assert.equal(prompt.question, fallback.at(-1));
        assert.doesNotMatch(messages[0].content, /nextQuestion/);
        assert.equal(prompt.interview, undefined);
      }
      const content = typeof result === "string" ? result : JSON.stringify(result);
      return { status: 200, data: { choices: [{ message: { content } }] } };
    };

    const tokenFor = async ({ _id }) => {
      const { id, token, expiresAt } = createSessionToken(_id);
      await Session.create({ _id: id, userId: _id, expiresAt });
      return "token=" + token;
    };
    const [cookie, otherCookie] = await Promise.all([tokenFor(owner), tokenFor(other)]);
    const origin = "https://example.test";
    const server = createApp({ origin }, () => true).listen(0, "127.0.0.1");
    t.after(() => server.close());
    await once(server, "listening");
    const requestId = randomUUID();
    const request = (path, body, userCookie = cookie) => fetch(`http://127.0.0.1:${server.address().port}/api/interview/${path}`, {
      method: body ? "POST" : "GET", body: body ? JSON.stringify(body) : undefined,
      headers: { Cookie: userCookie, Origin: origin, "Content-Type": "application/json", "Idempotency-Key": requestId },
    });
    const invalid = await request("generate-questions", { ...setup, projects: [{ ...projects[0], contribution: "x".repeat(201) }] });
    assert.equal(invalid.status, 400);
    assert.equal(calls, 0);
    const created = await request("generate-questions", setup);
    assert.equal(created.status, 200);
    const { interviewId } = await created.json();
    const before = await Interview.findById(interviewId).lean();
    assert.deepEqual(before.projects, projects);
    assert.deepEqual(before.skills, setup.skills);
    assert.equal(before.questions.length, 10);
    assert.equal((await (await request("generate-questions", setup)).json()).interviewId, interviewId);
    assert.equal((await User.findById(owner._id)).credits, 50);
    assert.equal((await request("question/start", { interviewId, questionIndex: 0 }, otherCookie)).status, 404);

    const begin = (questionIndex) => request("question/start", { interviewId, questionIndex });
    const submit = (questionIndex, answer) => request("submit-answer", { interviewId, questionIndex, answer });
    const first = await (await begin(0)).json();
    assert.equal(first.question.question, introductionQuestion);
    assert.equal(first.questionCount, 10);
    assert.equal((await submit(0, introduction)).status, 502);
    const interrupted = await (await request(`session/${interviewId}`)).json();
    assert.equal(interrupted.question.awaitingFeedback, true);
    const pending = submit(0, "Replacement text");
    try {
      await Promise.race([entered.promise, pending.then((response) => assert.fail(`Unexpected HTTP ${response.status}`))]);
      assert.equal((await submit(0, introduction)).status, 409);
      assert.equal((await begin(1)).status, 409);
    } finally {
      release.resolve();
    }
    assert.equal((await pending).status, 200);
    assert.equal((await submit(0, "Repeated text")).status, 200);
    const after = await Interview.findById(interviewId).lean();
    assert.equal(after.questions[0].score, 8);
    assert.equal(after.questions[0].nextQuestion, undefined);
    assert.deepEqual(after.questions[1], { ...before.questions[1], question: followUp });

    assert.equal((await (await begin(1)).json()).question.question, followUp);
    assert.equal((await (await request(`session/${interviewId}`)).json()).question.question, followUp);
    assert.equal((await submit(1, "I measured inventory lookups with an execution plan.")).status, 200);
    assert.equal((await (await begin(2)).json()).question.question, fallback[1]);
    const third = await submit(2, "The service kept warehouse counts in sync.");
    assert.equal(third.status, 200);
    assert.equal((await third.json()).feedback, grade.feedback);
    for (let index = 3; index < 9; index++) {
      const next = await begin(index);
      assert.equal(next.status, 200);
      if (index === 3) assert.equal((await next.json()).question.question, fallback[2]);
      if (index === 3) await Interview.updateOne({ _id: interviewId }, { $set: { "questions.3.startedAt": new Date(0) } });
      const skipped = await submit(index, index === 3 ? "Too late" : "");
      assert.equal(skipped.status, 200);
      const { feedback } = await skipped.json();
      assert.match(feedback, index === 3 ? /Time limit exceeded/ : /did not submit/);
    }
    const last = await (await begin(9)).json();
    assert.equal(last.question.timeLimit, 120);
    assert.equal((await submit(9, "I would isolate the repeated updates and verify stock.")).status, 200);
    assert.equal((await (await request(`session/${interviewId}`)).json()).index, 10);
    const report = await (await request("finish", { interviewId })).json();
    assert.equal(report.finalScore, 3.2);
    assert.equal(report.questionWiseScore.length, 10);
    assert.equal(report.questionWiseScore[1].question, followUp);
    assert.equal(calls, 6);
  });

  test("keeps a next question that started or received an answer while the grade was being evaluated", async () => {
    const user = await newUser();
    const profile = { userId: user._id, role: "Developer", experience: "2 years", mode: "Technical" };
    const planned = await generateInterviewQuestions(profile, async () => JSON.stringify({ questions: fallback }));
    for (const field of ["startedAt", "receivedAt", "submittedAt"]) {
      const { id } = await Interview.create({ ...profile, questions: planned });
      await beginQuestion(id, user._id, 0);
      await recordAnswer({ interviewId: id, userId: user._id, questionIndex: 0, answer: "I implemented a retry policy." },
        async () => {
          await Interview.updateOne({ _id: id }, { $set: { [`questions.1.${field}`]: new Date() } });
          return {
            confidence: 8, communication: 8, correctness: 8, score: 8, feedback: "Clear example.",
            nextQuestion: "What measurements did you use to evaluate the retry policy?", nextQuestionEvidence: "retry policy",
          };
        });
      const saved = await Interview.findById(id);
      assert.equal(saved.questions[0].score, 8);
      assert.equal(saved.questions[1].question, fallback[0]);
      assert.ok(saved.questions[1][field]);
    }
  });

  test("resumes and completes an existing five-question interview without replacing its questions", async () => {
    const user = await newUser();
    const { id } = await Interview.create({ userId: user._id, role: "Developer", experience: "2 years", mode: "HR", questions });
    for (let index = 0; index < questions.length; index++) {
      const progress = await beginQuestion(id, user._id, index);
      assert.equal(progress.questionCount, 5);
      assert.equal(progress.question.question, questions[index].question);
      assert.equal(progress.question.timeLimit, 60);
      await recordAnswer({ interviewId: id, userId: user._id, questionIndex: index, answer: "I led a retrospective." },
        async (_question, _answer, context) => {
          assert.equal(context, null);
          return {
            confidence: 8, communication: 8, correctness: 8, score: 8, feedback: "Clear example.",
            nextQuestion: "What did the retrospective uncover?", nextQuestionEvidence: "retrospective",
          };
        });
    }
    const completed = await completeInterview(id, user._id);
    assert.equal(completed.finalScore, 8);
    assert.deepEqual(completed.questionWiseScore.map(({ question }) => question), questions.map(({ question }) => question));
  });

  test("history keeps stable pages for tied timestamps and excludes pending and other users' interviews", async () => {
    const user = await newUser();
    const other = await newUser();
    const createdAt = new Date("2026-01-01T00:00:00Z");
    const entry = { userId: user._id, role: "Developer", experience: "2", mode: "HR", createdAt };
    const expected = await Interview.insertMany(Array.from({ length: 21 }, () => ({ ...entry })));
    await Interview.insertMany([{ ...entry, userId: other._id }, { ...entry, generationState: "pending" }]);
    const first = await interviewHistory(user._id);
    assert.equal(first.interviews.length, 20);
    assert.ok(first.nextCursor);
    const next = await interviewHistory(user._id, first.nextCursor);
    assert.equal(next.nextCursor, null);
    assert.deepEqual([...first.interviews, ...next.interviews].map(({ _id }) => String(_id)),
      expected.map(({ _id }) => String(_id)).sort().reverse());
    await assert.rejects(interviewHistory(user._id, ["invalid"]), { status: 400 });
  });
});
