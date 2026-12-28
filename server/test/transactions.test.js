import { createHmac, randomUUID } from "node:crypto";
import { once } from "node:events";
import assert from "node:assert/strict";
import { describe, before, after, test } from "node:test";
import mongoose from "mongoose";
import Interview from "../models/interview.model.js";
import Payment from "../models/payment.model.js";
import User from "../models/user.model.js";
import Session from "../models/session.model.js";
import { createApp } from "../app.js";
import { createSessionToken } from "../config/token.js";
import { findGoogleAccount } from "../services/accounts.js";
import { paymentHandlers } from "../controllers/payment.controller.js";
import { startInterview } from "../services/interviewCredits.js";
import { beginQuestion, completeInterview, recordAnswer } from "../services/interviewProgress.js";
import { interviewHistory } from "../services/interviewHistory.js";
import { fulfillPayment, plans, provisionOrder, reserveOrder } from "../services/payments.js";

const uri = process.env.TEST_MONGODB_URL;
const database = "aceit_test_" + randomUUID().replaceAll("-", "");
const questions = ["One", "Two", "Three", "Four", "Five"].map((number) =>
  ({ question: `Question ${number}?`, difficulty: "easy", timeLimit: 60 }));
const newUser = (credits = 100) => User.create({ email: `${randomUUID()}@gmail.com`, name: "Test", credits });
const newOrder = (userId) => reserveOrder(userId, randomUUID(), plans[0]);
const captured = (order) => ({
  id: "pay_Test", order_id: order.razorpayOrderId, status: "captured", amount: order.amountPaise,
  currency: order.currency, amount_refunded: 0,
});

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

  test("recovers a lost order response using the same receipt and rejects a competing checkout", async () => {
    const user = await newUser();
    const order = await newOrder(user._id);
    assert.equal(order.active, true);
    await assert.rejects(newOrder(user._id), { status: 409 });
    let remote;
    let creations = 0;
    const provider = {
      findOrders: async () => ({ items: remote ? [remote] : [] }),
      async createOrder(details) {
        creations++;
        remote = { id: "order_Recovered", ...details };
        throw new Error("Response lost");
      },
    };
    await assert.rejects(provisionOrder(order, provider), /Response lost/);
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
    assert.equal(outcomes[1 - winner].status, "rejected");
    assert.equal(outcomes[1 - winner].reason.status, 409);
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

    const handler = paymentHandlers({ fetchPayment: async () => payment });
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
      handler.verifyPayment({ userId: user._id, body }, { json: (result) => assert.equal(result.user.credits, 250) }),
      handler.webhook(webhook, { sendStatus: (status) => assert.equal(status, 204) }),
    ]);
    await handler.webhook(webhook, { sendStatus: (status) => assert.equal(status, 204) });
    assert.equal((await User.findById(user._id)).credits, 250);
    assert.equal((await Payment.findById(order._id)).active, false);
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
