import { createHmac, timingSafeEqual } from "node:crypto";
import mongoose from "mongoose";
import Payment from "../models/payment.model.js";
import User from "../models/user.model.js";
import { HttpError } from "../middlewares/errors.js";

export const plans = Object.freeze([
  { id: "basic", amount: 10_000, currency: "INR", credits: 150 },
  { id: "pro", amount: 50_000, currency: "INR", credits: 650 },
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
    amount: payment.amountPaise, currency: payment.currency, status: payment.status,
  };
}

export async function reserveOrder(userId, requestId, plan) {
  const requested = await Payment.findOne({ userId, requestId });
  if (requested) {
    if (requested.planId !== plan.id) throw new HttpError(409, "This checkout already uses another plan.");
    return requested;
  }
  try {
    const pending = await Payment.findOneAndUpdate(
      { userId, active: true },
      { $setOnInsert: {
        userId, requestId, planId: plan.id, amountPaise: plan.amount, currency: plan.currency, credits: plan.credits,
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

export async function provisionOrder(payment, provider) {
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
    const { items } = await provider.findOrders(receipt);
    if (!Array.isArray(items) || items.length > 1) throw new HttpError(502, "Checkout requires reconciliation.");
    const order = items[0] || await provider.createOrder({
      amount: claimed.amountPaise, currency: claimed.currency, receipt, partial_payment: false,
    });
    if (!validOrderId(order.id) || order.amount !== claimed.amountPaise ||
        order.currency !== claimed.currency || order.receipt !== receipt) {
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
  return payment.order_id === order.razorpayOrderId && validPaymentId(payment.id) &&
    payment.amount === order.amountPaise && payment.currency === order.currency;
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
  if (!paymentMatchesOrder(order, payment)) {
    throw new HttpError(409, "Payment details do not match this order.");
  }
  if (payment.status !== "captured" || payment.amount_refunded !== 0) {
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
