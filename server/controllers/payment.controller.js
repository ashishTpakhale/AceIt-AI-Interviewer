import Payment from "../models/payment.model.js";
import User from "../models/user.model.js";
import razorpay from "../services/razorpay.service.js";
import { publicUser } from "../services/accounts.js";
import { HttpError } from "../middlewares/errors.js";
import { reconcileCapturedRefunds, reconcilePaymentReversal } from "../services/paymentReversals.js";
import {
  assertPaidProviderOrder, assertProviderOrder, canReplaceQuote, checkoutOrder, fulfillPayment, obsoleteQuote, offerRemaining,
  paymentMatchesOrder, plans, provisionOrder, reserveOrder,
  validOrderId, validPaymentId, validRequestId, verifySignature,
} from "../services/payments.js";

async function checkoutUser(userId) {
  const user = await User.findById(userId).select("name email credits");
  if (!user) throw new HttpError(401, "Sign in to continue.");
  return user;
}

async function confirmCapture(order, payment, provider, remote) {
  if (!paymentMatchesOrder(order, payment)) throw new HttpError(409, "Payment details do not match this order.");
  if (payment.status === "authorized" && payment.captured === false) return { stage: "awaiting_capture" };
  if (!["captured", "refunded"].includes(payment.status) || payment.captured !== true) {
    throw new HttpError(409, "Razorpay has not confirmed a captured payment.");
  }
  assertPaidProviderOrder(order, remote ?? await provider.fetchOrder(order.razorpayOrderId));
  const user = payment.status === "captured" && payment.amount_refunded === 0
    ? await fulfillPayment(order, payment)
    : await reconcileCapturedRefunds(order, payment, provider);
  return user ? { stage: "paid", user } : { stage: "reconciling" };
}

export function paymentHandlers(provider = razorpay, { accountId, keyId, mode, checkout, pilotUserId } = {}) {
  function assertCheckoutAccess(userId) {
    if ((checkout ?? (mode === "live" ? "closed" : "public")) === "public") return;
    if (checkout === "pilot" && String(userId) === pilotUserId) return;
    throw new HttpError(403, "Purchases are currently unavailable.");
  }
  function assertPilotPlan(planId, amount) {
    if (checkout === "pilot" && (planId !== "offer" || amount !== 3900)) {
      throw new HttpError(403, "Only the ₹39 offer is available during the pilot.");
    }
  }
  function assertPayableQuote(order) {
    if (obsoleteQuote(order)) throw new HttpError(409, "This checkout uses an obsolete price. Contact support to reconcile it.");
    if (checkout === "pilot" && !order.pilot) throw new HttpError(409, "Resume the original pilot checkout.");
    assertPilotPlan(order.planId, order.amountPaise);
  }

  async function response(order, { stage, user }) {
    const paid = stage === "paid";
    const [remaining, settlement] = await Promise.all([
      offerRemaining(order.userId),
      paid ? Payment.findById(order._id).select("refunds").lean() : null,
    ]);
    const refunded = settlement?.refunds?.reduce((total, entry) => total + entry.amountPaise, 0) ?? 0;
    return {
      ...checkoutOrder(order), stage, status: paid ? "paid" : order.status, offerRemaining: remaining,
      ...(paid && { refundState: refunded === 0 ? "none" : refunded >= order.amountPaise ? "full" : "partial" }),
      ...(user && { user: publicUser(user) }),
      ...(stage === "ready" && { keyId }),
    };
  }

  async function recover(order) {
    if (order.status === "paid") return { stage: "paid", user: await checkoutUser(order.userId) };
    if (!order.active) throw new HttpError(409, "This checkout is no longer active.");
    if (!order.razorpayOrderId) return { stage: "preparing" };
    const [remote, { items }] = await Promise.all([
      provider.fetchOrder(order.razorpayOrderId),
      provider.fetchOrderPayments(order.razorpayOrderId),
    ]);
    assertProviderOrder(order, remote);
    if (!Array.isArray(items) || items.some((item) => !paymentMatchesOrder(order, item))) {
      throw new HttpError(502, "Unable to check payment status.");
    }
    const captured = items.filter((item) => item.captured === true && ["captured", "refunded"].includes(item.status));
    if (captured.length > 1) throw new HttpError(502, "Checkout requires reconciliation.");
    if (captured.length) return confirmCapture(order, captured[0], provider, remote);
    if (remote.status === "paid" || items.some(({ status }) => ["created", "authorized", "captured"].includes(status))) {
      return { stage: "awaiting_capture" };
    }
    return { stage: "ready" };
  }

  return {
    listPlans(req, res) {
      res.json(plans);
    },
    async getPendingOrder(req, res) {
      const [order, remaining] = await Promise.all([
        Payment.findOne({ userId: req.userId, active: true }),
        offerRemaining(req.userId),
      ]);
      res.json({ order: order && !canReplaceQuote(order) ? checkoutOrder(order) : null, offerRemaining: remaining });
    },
    async recoverOrder(req, res) {
      const { requestId } = req.body || {};
      if (!validRequestId(requestId) || Object.keys(req.body).length !== 1) {
        throw new HttpError(400, "A valid checkout request ID is required.");
      }
      let order = await Payment.findOne({ userId: req.userId, requestId });
      if (!order || canReplaceQuote(order)) throw new HttpError(404, "Payment order not found.");
      if (order.active && !order.razorpayOrderId && order.providerCreateStartedAt !== null) {
        order = await provisionOrder(order, provider, { recoveryOnly: true });
      }
      const result = await recover(order);
      if (result.stage === "ready") {
        assertCheckoutAccess(req.userId);
        assertPayableQuote(order);
      }
      res.json(await response(order, result));
    },
    async createOrder(req, res) {
      assertCheckoutAccess(req.userId);
      const { planId } = req.body || {};
      const plan = plans.find(({ id }) => id === planId);
      const requestId = req.get("Idempotency-Key");
      if (!plan || Object.keys(req.body).length !== 1 || !validRequestId(requestId)) {
        throw new HttpError(400, "A valid plan and checkout request ID are required.");
      }
      assertPilotPlan(plan.id, plan.amount);
      const reservation = await reserveOrder(req.userId, requestId, plan, { pilot: checkout === "pilot" });
      if (reservation.status === "paid") return res.json(await response(reservation, await recover(reservation)));
      if (!reservation.razorpayOrderId) assertPayableQuote(reservation);
      const order = await provisionOrder(reservation, provider);
      const result = await recover(order);
      if (result.stage === "ready") assertPayableQuote(order);
      res.json(await response(order, result));
    },
    async verifyPayment(req, res) {
      const { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature } = req.body || {};
      if (!validOrderId(orderId) || !validPaymentId(paymentId) || Object.keys(req.body).length !== 3) {
        throw new HttpError(400, "Invalid payment details.");
      }
      const order = await Payment.findOne({ userId: req.userId, razorpayOrderId: orderId, requestId: { $type: "string" } });
      if (!order) throw new HttpError(404, "Payment order not found.");
      if (!verifySignature(`${order.razorpayOrderId}|${paymentId}`, signature, process.env.RAZORPAY_KEY_SECRET)) {
        throw new HttpError(400, "Invalid payment signature.");
      }
      if (order.razorpayPaymentId && order.razorpayPaymentId !== paymentId) {
        throw new HttpError(409, "This order is already linked to a different payment.");
      }
      let result;
      if (order.status === "paid") {
        result = { stage: "paid", user: await checkoutUser(order.userId) };
      } else {
        const payment = await provider.fetchPayment(paymentId);
        if (payment?.id !== paymentId) throw new HttpError(502, "Unable to verify this payment.");
        result = await confirmCapture(order, payment, provider);
      }
      res.status(result.stage === "paid" ? 200 : 202).json({
        ...await response(order, result), success: result.stage === "paid",
      });
    },
    async webhook(req, res) {
      if (!Buffer.isBuffer(req.body) ||
          !verifySignature(req.body, req.get("X-Razorpay-Signature"), process.env.RAZORPAY_WEBHOOK_SECRET)) {
        throw new HttpError(400, "Invalid webhook signature.");
      }
      let event;
      try {
        event = JSON.parse(req.body);
      } catch {
        throw new HttpError(400, "Invalid webhook body.");
      }
      if (!event || typeof event.event !== "string" || (accountId && event.account_id !== accountId)) {
        throw new HttpError(400, "Invalid webhook account or event.");
      }
      if (await reconcilePaymentReversal(event, provider)) return res.sendStatus(204);
      if (!["payment.captured", "order.paid"].includes(event.event)) return res.sendStatus(204);
      const summary = event.payload?.payment?.entity;
      if (!validOrderId(summary?.order_id) || !validPaymentId(summary?.id)) {
        throw new HttpError(400, "Invalid webhook payment details.");
      }
      const order = await Payment.findOne({ razorpayOrderId: summary.order_id, requestId: { $type: "string" } });
      if (!order || (order.status === "paid" && order.razorpayPaymentId === summary.id)) return res.sendStatus(204);
      const payment = await provider.fetchPayment(summary.id);
      if (payment?.id !== summary.id) throw new HttpError(502, "Unable to verify this payment.");
      const { stage } = await confirmCapture(order, payment, provider);
      if (stage !== "paid") throw new HttpError(503, "Payment confirmation is still pending.");
      res.sendStatus(204);
    },
  };
}
