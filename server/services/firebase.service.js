import { applicationDefault, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { HttpError } from "../middlewares/errors.js";

const rejectedTokens = new Set([
  "auth/argument-error", "auth/invalid-argument", "auth/invalid-id-token",
  "auth/id-token-expired", "auth/id-token-revoked", "auth/user-disabled", "auth/user-not-found",
]);

export async function verifyGoogleToken(idToken) {
  const app = getApps()[0] || initializeApp({
    credential: applicationDefault(),
    projectId: process.env.FIREBASE_PROJECT_ID,
  });
  try {
    return await getAuth(app).verifyIdToken(idToken, true);
  } catch (error) {
    if (rejectedTokens.has(error.code)) throw new HttpError(401, "Google sign-in could not be verified.");
    throw new HttpError(503, "Google sign-in is temporarily unavailable.");
  }
}
