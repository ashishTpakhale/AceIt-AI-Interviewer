import mongoose from "mongoose"

const paymentSchema = new mongoose.Schema({
     userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    planId: String,
    amount: Number,
    credits: Number,
    razorpayOrderId: String,
    razorpayPaymentId: String,
    requestId: String,
    amountPaise: Number,
    currency: String,
    active: Boolean,
    provisioningUntil: Date,
    paidAt: Date,
    status: {
      type: String,
      enum: ["created", "paid", "failed"],
      default: "created",
    },
},{timestamps:true})

paymentSchema.index({ userId: 1, requestId: 1 }, {
    unique: true, partialFilterExpression: { requestId: { $type: "string" } },
});
paymentSchema.index({ userId: 1, active: 1 }, {
    unique: true, partialFilterExpression: { active: true },
});
for (const field of ["razorpayOrderId", "razorpayPaymentId"]) {
    paymentSchema.index({ [field]: 1 }, {
        unique: true, partialFilterExpression: { [field]: { $type: "string" }, active: { $exists: true } },
    });
}

const Payment = mongoose.model("Payment",paymentSchema)

export default Payment
