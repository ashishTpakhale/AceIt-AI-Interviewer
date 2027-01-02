import { createHmac, timingSafeEqual } from "node:crypto";
import mongoose from "mongoose";
import Payment from "../models/payment.model.js";
import User from "../models/user.model.js";
import { HttpError } from "../middlewares/errors.js";

export const offerLimit = 3;
export const offerPlanId = "offer";
export const plans = Object.freeze([
  { id: "basic", amount: 9_900, currency: "INR", credits: 150 },
  { id: "pro", amount: 49_900, currency: "INR", credits: 650 },
  { id: offerPlanId, amount: 3_900, currency: "INR", credits: 50, lifetimeLimit: offerLimit },
]);
export const validRequestId = (value) => typeof value === "string" && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(value);
export const validOrderId = (value) => typeof value === "string" && /^order_[A-Za-z0-9]{1,64}$/.test(value);
export const validPaymentId = (value) => typeof value === "string" && /^pay_[A-Za-z0-9]{1,64}$/.test(value);

export function verifySignature(message, signature, secret) {
  if (!secret || typeof signature !== "string" || !/^[a-f\d]{64}$/i.test(signature)) return false;
  const expected = createHmac("sha256", secret).update(message).digest();
  return timingSafeEqual(expected, Buffer.from(signature, "hex"));
}

export function checkoutOrder(payment) {
  return {
    id: payment.razorpayOrderId, planId: payment.planId, requestId: payment.requestId,
    amount: payment.amountPaise, currency: payment.currency, credits: payment.credits, status: payment.status,
  };
}

export async function offerRemaining(userId) {
  const purchased = await Payment.countDocuments({ userId, planId: offerPlanId, status: "paid" });
  return Math.max(0, offerLimit - purchased);
}

export function assertOfferReservation(order) {
  if (order.planId === offerPlanId &&
      (!Number.isInteger(order.offerSlot) || order.offerSlot < 1 || order.offerSlot > offerLimit)) {
    throw new HttpError(409, "This offer checkout requires reconciliation.");
  }
}

export function obsoleteQuote(order) {
  return !plans.some(({ id, amount, currency, credits }) =>
    order.planId === id && order.amountPaise === amount && order.currency === currency && order.credits === credits);
}

export function canReplaceQuote(order) {
  return order.active && order.status === "created" && obsoleteQuote(order) && !order.pilot &&
    !order.razorpayOrderId && !order.razorpayPaymentId && order.providerCreateStartedAt === null &&
    (!order.provisioningUntil || order.provisioningUntil <= new Date());
}

export async function reserveOrder(userId, requestId, plan, { pilot = false } = {}) {
  const requested = await Payment.findOne({ userId, requestId });
  if (requested) {
    if (requested.planId !== plan.id) throw new HttpError(409, "This checkout already uses another plan.");
    return requested;
  }
  if (pilot) {
    const previous = await Payment.findOne({ pilot: true });
    if (previous) {
      if (previous.userId.equals(userId) && previous.requestId === requestId && previous.planId === plan.id) return previous;
      throw new HttpError(409, "The pilot order has already been reserved. Resume the original checkout.");
    }
  }
  const active = await Payment.findOne({ userId, active: true });
  if (active && canReplaceQuote(active)) {
    await Payment.updateOne({
      _id: active._id, active: true, status: "created", razorpayOrderId: null, razorpayPaymentId: null,
      planId: active.planId, amountPaise: active.amountPaise, currency: active.currency, credits: active.credits,
      pilot: { $ne: true },
      providerCreateStartedAt: { $type: "null" },
      $or: [{ provisioningUntil: null }, { provisioningUntil: { $lte: new Date() } }],
    }, { $set: { active: false, status: "failed" }, $unset: { offerSlot: 1, provisioningUntil: 1 } });
  }
  let offerSlot;
  if (plan.id === offerPlanId) {
    const remaining = await offerRemaining(userId);
    if (remaining === 0) throw new HttpError(409, "You have used all three lifetime offer purchases.");
    // A unique slot prevents a stale eligibility read from reserving a fourth order.
    offerSlot = offerLimit - remaining + 1;
  }
  try {
    const pending = await Payment.findOneAndUpdate(
      { userId, active: true },
      { $setOnInsert: {
        userId, requestId, planId: plan.id, amountPaise: plan.amount, currency: plan.currency, credits: plan.credits,
        providerCreateStartedAt: null,
        ...(pilot && { pilot: true }),
        ...(offerSlot != null && { offerSlot }),
      } },
      { upsert: true, returnDocument: "after" },
    );
    if (pending.requestId !== requestId) throw new HttpError(409, "Resume the pending checkout first.");
    if (pending.planId !== plan.id) throw new HttpError(409, "This checkout already uses another plan.");
    return pending;
  } catch (error) {
    if (error.code !== 11000) throw error;
    const concurrent = await Payment.findOne({ userId, requestId, planId: plan.id });
    if (concurrent) return concurrent;
    throw new HttpError(409, "Checkout changed. Refresh your balance before retrying.");
  }
}

export async function provisionOrder(payment, provider, { recoveryOnly = false } = {}) {
  assertOfferReservation(payment);
  if (payment.razorpayOrderId || payment.status === "paid") return payment;
  const now = new Date();
  const lease = new Date(now.getTime() + 35_000);
  const claimed = await Payment.findOneAndUpdate(
    { _id: payment._id, active: true, razorpayOrderId: null,
      $or: [{ provisioningUntil: null }, { provisioningUntil: { $lte: now } }] },
    { $set: { provisioningUntil: lease } },
    { returnDocument: "after" },
  );
  if (!claimed) throw new HttpError(409, "Checkout is being prepared. Retry in a moment.");

  const receipt = `aceit_${claimed._id}`;
  try {
    // Older reservations lack the marker and may already have reached Razorpay.
    const previouslyAttempted = claimed.providerCreateStartedAt !== null;
    const attemptedAt = previouslyAttempted ? (claimed.providerCreateStartedAt ?? claimed.createdAt) : undefined;
    const { items } = await provider.findOrders(receipt, attemptedAt);
    if (!Array.isArray(items) || items.length > 1) throw new HttpError(502, "Checkout requires reconciliation.");
    let order = items[0];
    if (!order) {
      if (previouslyAttempted || recoveryOnly) {
        throw new HttpError(409, "Razorpay has not located this checkout. Check again shortly or contact support.");
      }
      // Record the attempt before sending it. Razorpay can accept duplicate receipts.
      const started = await Payment.updateOne(
        { _id: claimed._id, provisioningUntil: lease, providerCreateStartedAt: { $type: "null" } },
        { $set: { providerCreateStartedAt: new Date() } },
      );
      if (!started.modifiedCount) throw new HttpError(409, "Checkout changed. Retry in a moment.");
      order = await provider.createOrder({
        amount: claimed.amountPaise, currency: claimed.currency, receipt, partial_payment: false,
      });
    }
    if (!validOrderId(order.id) || order.amount !== claimed.amountPaise ||
        order.currency !== claimed.currency || order.receipt !== receipt || order.partial_payment === true) {
      throw new HttpError(502, "Checkout requires reconciliation.");
    }
    const saved = await Payment.findOneAndUpdate(
      { _id: claimed._id, provisioningUntil: lease },
      { $set: { razorpayOrderId: order.id }, $unset: { provisioningUntil: "" } },
      { returnDocument: "after" },
    );
    if (!saved) throw new HttpError(409, "Checkout changed. Retry in a moment.");
    return saved;
  } finally {
    await Payment.updateOne({ _id: claimed._id, provisioningUntil: lease }, { $unset: { provisioningUntil: "" } });
  }
}

export function paymentMatchesOrder(order, payment) {
  return payment?.order_id === order.razorpayOrderId && validPaymentId(payment.id) &&
    payment.amount === order.amountPaise && payment.currency === order.currency;
}

export function assertProviderOrder(local, remote) {
  if (remote?.id !== local.razorpayOrderId || remote.amount !== local.amountPaise ||
      remote.currency !== local.currency || remote.receipt !== `aceit_${local._id}` || remote.partial_payment === true ||
      !["created", "attempted", "paid"].includes(remote.status)) {
    throw new HttpError(502, "Unable to verify the provider order.");
  }
}

export function assertPaidProviderOrder(local, remote) {
  assertProviderOrder(local, remote);
  if (remote.status !== "paid" || remote.amount_paid !== local.amountPaise || remote.amount_due !== 0) {
    throw new HttpError(409, "Razorpay has not confirmed full payment for this order yet.");
  }
}

export async function adjustPaymentCredits(userId, delta, session) {
  const user = await User.findById(userId).session(session).select("name email credits creditDebt");
  if (!user) throw new HttpError(409, "The payment account requires reconciliation.");
  if (delta !== 0) {
    const balance = user.credits - (user.creditDebt || 0) + delta;
    user.credits = Math.max(0, balance);
    user.creditDebt = Math.max(0, -balance);
    await user.save({ session, validateModifiedOnly: true });
  }
  return user;
}

export async function fulfillPayment(order, payment) {
  assertOfferReservation(order);
  if (!paymentMatchesOrder(order, payment)) {
    throw new HttpError(409, "Payment details do not match this order.");
  }
  if (payment.status !== "captured" || payment.captured !== true || payment.amount_refunded !== 0) {
    throw new HttpError(409, "Payment has not been captured in full.");
  }
  return mongoose.connection.transaction(async (session) => {
    const updated = await Payment.findOneAndUpdate(
      { _id: order._id, userId: order.userId, requestId: order.requestId, active: true, status: "created",
        razorpayPaymentId: null },
      { $set: { status: "paid", active: false, razorpayPaymentId: payment.id, paidAt: new Date() } },
      { session, returnDocument: "after" },
    );
    if (updated) return adjustPaymentCredits(order.userId, updated.credits, session);
    const existing = await Payment.findOne({ _id: order._id, status: "paid", razorpayPaymentId: payment.id }).session(session);
    if (!existing) throw new HttpError(409, "This payment requires reconciliation.");
    return adjustPaymentCredits(order.userId, 0, session);
  });
}
