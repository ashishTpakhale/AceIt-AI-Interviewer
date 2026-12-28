import User from "../models/user.model.js";
import { HttpError } from "../middlewares/errors.js";

const emailCollation = { locale: "en", strength: 2 };

export function publicUser(user) {
  return { _id: user._id, name: user.name, email: user.email, credits: user.credits };
}

export async function findGoogleAccount(claims, users = User) {
  const { uid, email, email_verified: verified, firebase, name, hd } = claims;
  if (typeof uid !== "string" || !uid || typeof email !== "string" || email.length > 254 ||
      !/^[^\s@]+@[^\s@]+$/.test(email) || verified !== true || firebase?.sign_in_provider !== "google.com") {
    throw new HttpError(401, "A verified Google account is required.");
  }
  const emailAddress = email.toLowerCase();
  const existing = await users.findOne({ firebaseUid: uid });
  if (existing) return existing;

  const matches = await users.find({ email: emailAddress }).collation(emailCollation).limit(2);
  const [legacy] = matches;
  if (matches.length > 1 || (legacy?.firebaseUid && legacy.firebaseUid !== uid)) {
    throw new HttpError(409, "This account requires support to link Google sign-in.");
  }
  if (legacy?.firebaseUid === uid) return legacy;

  // A Google account using an external address may no longer control that mailbox.
  const domain = emailAddress.split("@")[1];
  if (legacy && domain !== "gmail.com" && domain !== hd) {
    throw new HttpError(409, "This account requires support to link Google sign-in.");
  }

  try {
    if (!legacy) {
      return await users.create({
        firebaseUid: uid, email: emailAddress,
        name: typeof name === "string" && name.trim() ? name.trim().slice(0, 100) : emailAddress,
      });
    }
    const linked = await users.findOneAndUpdate(
      { _id: legacy._id, email: legacy.email, firebaseUid: null },
      { $set: { firebaseUid: uid } },
      { returnDocument: "after" },
    );
    if (linked) return linked;
  } catch (error) {
    if (error.code !== 11000) throw error;
  }
  const concurrent = await users.findOne({ firebaseUid: uid });
  if (concurrent) return concurrent;
  throw new HttpError(409, "This account requires support to link Google sign-in.");
}
