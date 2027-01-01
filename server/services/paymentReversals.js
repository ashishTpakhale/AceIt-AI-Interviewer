import mongoose from "mongoose";
import Payment from "../models/payment.model.js";
import { HttpError } from "../middlewares/errors.js";
import {
  adjustPaymentCredits, assertOfferReservation, assertPaidProviderOrder, paymentMatchesOrder, validOrderId, validPaymentId,
} from "./payments.js";

const disputeStatuses = new Map([
  ["payment.dispute.created", "open"],
  ["payment.dispute.action_required", "open"],
  ["payment.dispute.under_review", "under_review"],
  ["payment.dispute.won", "won"],
  ["payment.dispute.lost", "lost"],
  ["payment.dispute.closed", "closed"],
]);
const resolvedDisputes = new Set(["won", "lost", "closed"]);
const validAmount = (amount) => Number.isSafeInteger(amount) && amount >= 0;
const refundId = /^rfnd_[A-Za-z0-9]{1,64}$/;

export async function reconcileCapturedRefunds(order, payment, provider) {
  if (!paymentMatchesOrder(order, payment) || payment.captured !== true ||
      !["captured", "refunded"].includes(payment.status) || !validAmount(payment.amount_refunded) ||
      payment.amount_refunded > order.amountPaise) {
    throw new HttpError(409, "Payment refund details do not match this order.");
  }
  const { items } = await provider.fetchRefunds(payment.id);
  if (!Array.isArray(items) || items.length >= 100 || items.some((item) =>
    !refundId.test(item?.id ?? "") || item.payment_id !== payment.id || item.currency !== order.currency ||
    !validAmount(item.amount) || item.amount === 0 || item.amount > order.amountPaise ||
    !["pending", "processed", "failed"].includes(item.status))) {
    throw new HttpError(502, "Unable to reconcile the provider refund list.");
  }
  return applyReversals(order, payment, {
    refunds: items.filter(({ status }) => status === "processed").map(({ id, amount }) => ({ id, amountPaise: amount })),
  });
}

export async function reconcilePaymentReversal(event, provider) {
  const refund = event?.event === "refund.processed" || event?.event === "refund.failed";
  const status = disputeStatuses.get(event?.event);
  if (!refund && !status) return false;

  const entity = event.payload?.[refund ? "refund" : "dispute"]?.entity;
  const idPattern = refund ? refundId : /^disp_[A-Za-z0-9]{1,64}$/;
  const expectedStatus = refund ? event.event.slice("refund.".length) : status;
  if (typeof entity?.id !== "string" || !idPattern.test(entity.id) || !validPaymentId(entity.payment_id) ||
      entity.status !== expectedStatus || !validAmount(entity.amount) || entity.amount === 0 ||
      (!refund && (!validAmount(event.created_at) || !validAmount(entity.amount_deducted) ||
        entity.amount_deducted > entity.amount))) {
    throw new HttpError(400, "Invalid payment reversal details.");
  }

  const payment = await provider.fetchPayment(entity.payment_id);
  if (payment?.id !== entity.payment_id) throw new HttpError(502, "Unable to verify this payment.");
  if (payment.order_id === null) return true;
  if (!validOrderId(payment.order_id)) throw new HttpError(502, "Unable to verify this payment.");
  const order = await Payment.findOne({ razorpayOrderId: payment.order_id, requestId: { $type: "string" } });
  if (!order || (order.razorpayPaymentId && order.razorpayPaymentId !== payment.id)) return true;

  if (!paymentMatchesOrder(order, payment) || entity.currency !== order.currency || entity.amount > order.amountPaise ||
      (!refund && entity.base_currency != null && entity.base_currency !== order.currency) ||
      !validAmount(payment.amount_refunded) || payment.amount_refunded > order.amountPaise) {
    throw new HttpError(409, "Payment reversal does not match this order.");
  }

  if (order.status !== "paid" && payment.status === "refunded" && payment.captured === false) {
    // A refunded authorization can belong to an order that still has another payable attempt.
    return true;
  }
  if ((payment.status !== "captured" && payment.status !== "refunded") ||
      payment.captured !== true) {
    throw new HttpError(409, "Payment reversal requires reconciliation.");
  }

  if (order.status !== "paid") assertPaidProviderOrder(order, await provider.fetchOrder(order.razorpayOrderId));

  await applyReversals(order, payment, {
    dispute: refund ? null : {
      id: entity.id, status, amountPaise: entity.amount_deducted, eventTime: event.created_at,
      resolved: resolvedDisputes.has(status),
    },
    refunds: expectedStatus === "processed" ? [{ id: entity.id, amountPaise: entity.amount }] : [],
    failedRefund: refund && expectedStatus === "failed",
  });
  return true;
}

async function applyReversals(order, payment, { dispute, refunds, failedRefund }) {
  assertOfferReservation(order);
  return mongoose.connection.transaction(async (session) => {
    const current = await Payment.findById(order._id).session(session);
    if (!current || (current.razorpayPaymentId && current.razorpayPaymentId !== payment.id)) return null;
    const wasPaid = current.status === "paid";
    if (!wasPaid && (current.status !== "created" || !current.active)) return null;

    if (dispute) applyDispute(current, dispute);
    for (const refund of refunds) {
      const recorded = current.refunds.find(({ id }) => id === refund.id);
      if (recorded && recorded.amountPaise !== refund.amountPaise) {
        throw new HttpError(409, "Payment reversal requires reconciliation.");
      }
      if (!recorded) current.refunds.push(refund);
    }

    const refunded = current.refunds.reduce((total, entry) => total + entry.amountPaise, 0);
    if (refunded > current.amountPaise) throw new HttpError(409, "Payment reversal requires reconciliation.");
    const disputed = current.disputes.reduce((total, entry) => total + entry.amountPaise, 0);
    const reversed = Math.min(current.amountPaise, refunded + disputed);
    if (refunded > 0 && disputed > 0) current.reconciliationRequiredAt ??= new Date();
    const revoked = Math.floor(current.credits * reversed / current.amountPaise);

    // Razorpay reports pending refunds in the aggregate. Book only processed refunds, and
    // postpone a new award or release until we can account for the full reported amount.
    const requiredRefunds = payment.status === "refunded" ? current.amountPaise : payment.amount_refunded;
    const refundsAccountedFor = refunded >= requiredRefunds;
    const previouslyRevoked = current.revokedCredits ?? 0;
    if (!wasPaid && failedRefund && !current.razorpayPaymentId) return null;

    let user;
    current.razorpayPaymentId = payment.id;
    if (wasPaid) {
      current.revokedCredits = refundsAccountedFor ? revoked : Math.max(previouslyRevoked, revoked);
      const delta = previouslyRevoked - current.revokedCredits;
      user = await adjustPaymentCredits(current.userId, delta, session);
      if (delta < 0 && user.creditDebt > 0) current.reconciliationRequiredAt ??= new Date();
    } else if (refundsAccountedFor) {
      current.status = "paid";
      current.active = false;
      current.paidAt = new Date();
      current.revokedCredits = revoked;
      user = await adjustPaymentCredits(current.userId, current.credits - revoked, session);
    }
    if (current.isModified()) await current.save({ session });
    return user ?? null;
  });
}

function applyDispute(order, update) {
  const index = order.disputes.findIndex(({ id }) => id === update.id);
  if (index === -1) {
    order.disputes.push(update);
    return;
  }
  const previous = order.disputes[index];
  if (update.eventTime < previous.eventTime || (previous.resolved && !update.resolved)) return;
  if (update.eventTime === previous.eventTime) {
    // Final outcomes win timestamp ties. Otherwise keep the larger reported deduction.
    if (previous.resolved !== update.resolved ? previous.resolved : update.amountPaise <= previous.amountPaise) return;
  }
  order.disputes.splice(index, 1, update);
}
