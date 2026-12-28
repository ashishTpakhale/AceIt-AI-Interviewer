import mongoose from "mongoose";
import Interview from "../models/interview.model.js";
import User from "../models/user.model.js";
import { HttpError } from "../middlewares/errors.js";

const cost = 50;

async function generationResult(interview, user) {
  const account = user || await User.findById(interview.userId).select("name credits");
  if (!account) throw new HttpError(401, "Sign in to continue.");
  return {
    interviewId: interview._id, creditsLeft: account.credits, userName: account.name,
    questions: interview.questions.map(({ _id, question, difficulty, timeLimit }) => ({ _id, question, difficulty, timeLimit })),
  };
}

export async function commitInterview(interview, lease, questions) {
  return mongoose.connection.transaction(async (session) => {
    const saved = await Interview.findOneAndUpdate(
      { _id: interview._id, generationState: "pending", generationLease: lease },
      { $set: { questions, generationState: "ready" }, $unset: { generationLease: "" } },
      { session, returnDocument: "after", runValidators: true },
    );
    if (!saved) throw new HttpError(409, "Interview setup changed. Please retry.");
    const user = await User.findOneAndUpdate(
      { _id: interview.userId, credits: { $gte: cost } },
      { $inc: { credits: -cost } },
      { session, returnDocument: "after" },
    ).select("name credits");
    if (!user) throw new HttpError(409, "You need 50 credits to start an interview.");
    return generationResult(saved, user);
  });
}

export async function startInterview({ userId, requestId, role, experience, mode, generate }) {
  let interview;
  try {
    interview = await Interview.findOneAndUpdate(
      { userId, requestId },
      { $setOnInsert: { role, experience, mode, generationState: "pending" } },
      { upsert: true, returnDocument: "after", runValidators: true },
    );
  } catch (error) {
    if (error.code !== 11000) throw error;
    interview = await Interview.findOne({ userId, requestId });
    if (!interview) throw error;
  }
  if (interview.generationState === "ready") return generationResult(interview);
  if (interview.role !== role || interview.experience !== experience || interview.mode !== mode) {
    throw new HttpError(409, "This request ID belongs to another interview setup.");
  }
  if (!await User.exists({ _id: userId, credits: { $gte: cost } })) {
    throw new HttpError(409, "You need 50 credits to start an interview.");
  }
  const now = new Date();
  const lease = new Date(now.getTime() + 60_000);
  const claimed = await Interview.findOneAndUpdate(
    { _id: interview._id, generationState: "pending",
      $or: [{ generationLease: null }, { generationLease: { $lte: now } }] },
    { $set: { generationLease: lease } },
    { returnDocument: "after" },
  );
  if (!claimed) throw new HttpError(409, "This interview is being prepared. Retry in a moment.");
  try {
    return await commitInterview(claimed, lease, await generate());
  } finally {
    await Interview.updateOne({ _id: claimed._id, generationLease: lease }, { $unset: { generationLease: "" } });
  }
}
