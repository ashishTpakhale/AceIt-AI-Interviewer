import mongoose from "mongoose";
import Interview from "../models/interview.model.js";
import { HttpError } from "../middlewares/errors.js";

export async function findOwnedInterview(id, userId, interviews = Interview) {
  if (typeof id !== "string" || !mongoose.isObjectIdOrHexString(id)) {
    throw new HttpError(400, "Invalid interview ID.");
  }
  const interview = await interviews.findOne({ _id: id, userId, generationState: { $ne: "pending" } });
  if (!interview) throw new HttpError(404, "Interview not found.");
  return interview;
}
