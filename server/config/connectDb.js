import mongoose from "mongoose";
import User from "../models/user.model.js";
import Session from "../models/session.model.js";
import Payment from "../models/payment.model.js";
import Interview from "../models/interview.model.js";

export class MongoStartupError extends Error {}

function connectionDiagnostic(error) {
  if (error?.name === "MongoParseError" || error?.name === "MongoInvalidArgumentError" ||
      error?.cause?.code === "ERR_INVALID_URL") {
    return "MongoDB connection URI is invalid. Check MONGODB_URL.";
  }
  if (error?.code === 18 || error?.codeName === "AuthenticationFailed" ||
      (error?.code === 8000 && /\b(?:bad auth|authentication failed)\b/i.test(error.message))) {
    return "MongoDB authentication failed. Verify the Atlas database user and encoded credentials in MONGODB_URL.";
  }
  if (["ENOTFOUND", "ENODATA", "EAI_AGAIN"].includes(error?.code) || error?.syscall === "querySrv") {
    return "MongoDB DNS lookup failed. Verify the Atlas cluster hostname in MONGODB_URL.";
  }
  return "MongoDB connection failed. Check cluster availability and the Atlas IP access list for the service's outbound CIDRs.";
}

export default async function connectDb(uri) {
  try {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 8000 });
  } catch (error) {
    throw new MongoStartupError(connectionDiagnostic(error));
  }

  let topology;
  try {
    topology = await mongoose.connection.db.admin().command({ hello: 1 });
  } catch {
    throw new MongoStartupError("MongoDB topology check failed. Verify that the cluster can respond to the hello command.");
  }
  if ((!topology.setName && topology.msg !== "isdbgrid") || !topology.logicalSessionTimeoutMinutes) {
    throw new MongoStartupError("MongoDB must support multi-document transactions. Use a replica set or sharded cluster.");
  }

  try {
    await Promise.all([User.init(), Session.init(), Payment.init(), Interview.init()]);
  } catch (error) {
    if (error?.code === 13) {
      throw new MongoStartupError("MongoDB index setup was denied. Verify readWrite access to the application database.");
    }
    if (error?.code === 11000) {
      throw new MongoStartupError("MongoDB index setup found duplicate values. Review the application data before retrying.");
    }
    throw new MongoStartupError("MongoDB index setup failed. Check cluster availability and application database permissions.");
  }
}
