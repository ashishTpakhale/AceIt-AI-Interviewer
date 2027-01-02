import mongoose from "mongoose"

const refundSchema = new mongoose.Schema({
    id: String,
    amountPaise: Number,
}, { _id: false });

const disputeSchema = new mongoose.Schema({
    id: String,
    amountPaise: Number,
    resolved: Boolean,
    status: String,
    eventTime: Number,
}, { _id: false });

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
    providerCreateStartedAt: Date,
    paidAt: Date,
    offerSlot: { type: Number, min: 1, max: 3 },
    pilot: Boolean,
    reconciliationRequiredAt: Date,
    refunds: [refundSchema],
    disputes: [disputeSchema],
    revokedCredits: Number,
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
paymentSchema.index({ userId: 1, offerSlot: 1 }, {
    unique: true, partialFilterExpression: { offerSlot: { $type: "number" } },
});
paymentSchema.index({ pilot: 1 }, {
    unique: true, partialFilterExpression: { pilot: true },
});
for (const field of ["razorpayOrderId", "razorpayPaymentId"]) {
    paymentSchema.index({ [field]: 1 }, {
        unique: true, partialFilterExpression: { [field]: { $type: "string" }, active: { $exists: true } },
    });
}

const Payment = mongoose.model("Payment",paymentSchema)

export default Payment
