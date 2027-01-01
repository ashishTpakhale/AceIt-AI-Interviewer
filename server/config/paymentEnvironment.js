import mongoose from "mongoose";
import Payment from "../models/payment.model.js";

export class PaymentStartupError extends Error {}

export async function assertPaymentEnvironment({ mode, accountId }) {
  const environments = mongoose.connection.db.collection("payment_environment");
  const identity = { _id: "razorpay" };
  let binding = await environments.findOne(identity);
  if (!binding) {
    if (mode === "live" || await Payment.exists({ requestId: { $type: "string" } })) {
      throw new PaymentStartupError("Payment database is not bound. Follow the Razorpay migration steps.");
    }
    binding = await environments.findOneAndUpdate(identity, { $setOnInsert: { mode, accountId } }, {
      upsert: true, returnDocument: "after",
    });
  }
  if (binding?.mode !== mode || binding.accountId !== accountId) {
    throw new PaymentStartupError("Payment database Razorpay mode or account does not match configuration.");
  }
}
