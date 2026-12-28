import mongoose from "mongoose";
import Interview from "../models/interview.model.js";
import { HttpError } from "../middlewares/errors.js";

const pageSize = 20;

export async function interviewHistory(userId, cursor) {
  const filter = { userId, generationState: { $ne: "pending" } };
  if (cursor !== undefined) {
    if (typeof cursor !== "string" || !/^[A-Za-z0-9_-]{65,68}$/.test(cursor)) {
      throw new HttpError(400, "Invalid history cursor.");
    }
    const [timestamp, id, extra] = Buffer.from(cursor, "base64url").toString().split("|");
    const date = new Date(timestamp);
    if (extra !== undefined || !Number.isFinite(date.getTime()) || date.toISOString() !== timestamp ||
        typeof id !== "string" || !mongoose.isObjectIdOrHexString(id)) {
      throw new HttpError(400, "Invalid history cursor.");
    }
    filter.$or = [{ createdAt: { $lt: date } }, { createdAt: date, _id: { $lt: id } }];
  }
  const records = await Interview.find(filter).sort({ createdAt: -1, _id: -1 })
    .select("role experience mode finalScore status createdAt").limit(pageSize + 1).lean();
  const interviews = records.slice(0, pageSize);
  const last = interviews.at(-1);
  const nextCursor = records.length > pageSize
    ? Buffer.from(`${last.createdAt.toISOString()}|${last._id}`).toString("base64url") : null;
  return { interviews, nextCursor };
}
