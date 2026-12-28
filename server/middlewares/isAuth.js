import mongoose from "mongoose";
import { verifySessionToken } from "../config/token.js";
import Session from "../models/session.model.js";
import { HttpError } from "./errors.js";

export function authenticate({ sessions = Session, optional = false } = {}) {
  return async (req, res, next) => {
    let claims;
    try {
      claims = verifySessionToken(req.cookies?.token);
    } catch (error) {
      if (!["JsonWebTokenError", "TokenExpiredError", "NotBeforeError"].includes(error.name)) throw error;
    }
    if (typeof claims?.jti === "string" && mongoose.isObjectIdOrHexString(claims.sub)) {
      const active = await sessions.exists({ _id: claims.jti, userId: claims.sub, expiresAt: { $gt: new Date() } });
      if (active) {
        req.userId = claims.sub;
        req.sessionId = claims.jti;
        return next();
      }
    }
    if (optional) return next();
    throw new HttpError(401, "Sign in to continue.");
  };
}

export default authenticate();
