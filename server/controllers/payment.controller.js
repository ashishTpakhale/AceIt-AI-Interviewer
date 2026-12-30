import Payment from "../models/payment.model.js";
import User from "../models/user.model.js";
import razorpay from "../services/razorpay.service.js";
import { publicUser } from "../services/accounts.js";
import { HttpError } from "../middlewares/errors.js";
import { reconcilePaymentReversal } from "../services/paymentReversals.js";
import {
  checkoutOrder, fulfillPayment, plans, provisionOrder, reserveOrder,
  validOrderId, validPaymentId, validRequestId, verifySignature,
} from "../services/payments.js";

export function paymentHandlers(provider = razorpay) {
  return {
    listPlans(req, res) {
      res.json(plans);
    },
    async getPendingOrder(req, res) {
      const order = await Payment.findOne({ userId: req.userId, active: true });
      res.json({ order: order ? checkoutOrder(order) : null });
    },
    async createOrder(req, res) {
      const { planId } = req.body || {};
      const plan = plans.find(({ id }) => id === planId);
      const requestId = req.get("Idempotency-Key");
      if (!plan || Object.keys(req.body).length !== 1 || !validRequestId(requestId)) {
        throw new HttpError(400, "A valid plan and checkout request ID are required.");
      }
      const pending = await reserveOrder(req.userId, requestId, plan);
      const order = await provisionOrder(pending, provider);
      if (order.status === "paid") {
        const user = await User.findById(req.userId).select("name email credits");
        if (!user) throw new HttpError(401, "Sign in to continue.");
        return res.json({ ...checkoutOrder(order), user: publicUser(user) });
      }
      const { items } = await provider.fetchOrderPayments(order.razorpayOrderId);
      if (!Array.isArray(items)) throw new HttpError(502, "Unable to check payment status.");
      const captured = items.find((payment) => payment.status === "captured");
      if (captured) {
        const user = await fulfillPayment(order, captured);
        return res.json({ ...checkoutOrder(order), status: "paid", user: publicUser(user) });
      }
      if (items.some((payment) => payment.status === "authorized")) {
        throw new HttpError(409, "Payment is awaiting capture. Check again shortly.");
      }
      res.json(checkoutOrder(order));
    },
    async verifyPayment(req, res) {
      const { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature } = req.body || {};
      if (!validOrderId(orderId) || !validPaymentId(paymentId)) throw new HttpError(400, "Invalid payment details.");
      const order = await Payment.findOne({ userId: req.userId, razorpayOrderId: orderId, requestId: { $type: "string" } });
      if (!order) throw new HttpError(404, "Payment order not found.");
      if (!verifySignature(`${order.razorpayOrderId}|${paymentId}`, signature, process.env.RAZORPAY_KEY_SECRET)) {
        throw new HttpError(400, "Invalid payment signature.");
      }
      if (order.status === "paid" && order.razorpayPaymentId === paymentId) {
        const user = await User.findById(req.userId).select("name email credits");
        if (!user) throw new HttpError(401, "Sign in to continue.");
        return res.json({ success: true, user: publicUser(user) });
      }
      const payment = await provider.fetchPayment(paymentId);
      if (payment.id !== paymentId) throw new HttpError(502, "Unable to verify this payment.");
      const user = await fulfillPayment(order, payment);
      res.json({ success: true, user: publicUser(user) });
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
      if (await reconcilePaymentReversal(event, provider)) return res.sendStatus(204);
      if (!["payment.captured", "order.paid"].includes(event?.event)) return res.sendStatus(204);
      const summary = event.payload?.payment?.entity;
      if (!validOrderId(summary?.order_id) || !validPaymentId(summary?.id)) {
        throw new HttpError(400, "Invalid webhook payment details.");
      }
      const order = await Payment.findOne({ razorpayOrderId: summary.order_id, requestId: { $type: "string" } });
      if (!order) return res.sendStatus(204);
      if (order.status === "paid" && order.razorpayPaymentId === summary.id) return res.sendStatus(204);
      const payment = await provider.fetchPayment(summary.id);
      if (payment.id !== summary.id) throw new HttpError(502, "Unable to verify this payment.");
      await fulfillPayment(order, payment);
      res.sendStatus(204);
    },
  };
}
