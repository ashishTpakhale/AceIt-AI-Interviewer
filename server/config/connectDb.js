import mongoose from "mongoose";
import User from "../models/user.model.js";
import Session from "../models/session.model.js";
import Payment from "../models/payment.model.js";
import Interview from "../models/interview.model.js";

export default async function connectDb(uri) {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 8000 });
  const topology = await mongoose.connection.db.admin().command({ hello: 1 });
  if ((!topology.setName && topology.msg !== "isdbgrid") || !topology.logicalSessionTimeoutMinutes) {
    throw new Error("MongoDB must support multi-document transactions.");
  }
  await Promise.all([User.init(), Session.init(), Payment.init(), Interview.init()]);
}
