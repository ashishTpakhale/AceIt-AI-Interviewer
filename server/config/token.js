import { randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";

export const sessionDuration = 7 * 24 * 60 * 60;
const issuer = "aceit";
const audience = "aceit-web";

export function createSessionToken(userId) {
  const id = randomUUID();
  const token = jwt.sign({}, process.env.JWT_SECRET, {
    algorithm: "HS256", issuer, audience, subject: String(userId), jwtid: id,
    expiresIn: sessionDuration,
  });
  return { id, token, expiresAt: new Date(Date.now() + sessionDuration * 1000) };
}

export function verifySessionToken(token) {
  return jwt.verify(token, process.env.JWT_SECRET, { algorithms: ["HS256"], issuer, audience });
}

export function sessionCookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: process.env.COOKIE_SAME_SITE === "none" ? "none" : "lax",
    path: "/",
  };
}
