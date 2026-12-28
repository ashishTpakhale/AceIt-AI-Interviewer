import { createSessionToken, sessionCookieOptions, sessionDuration } from "../config/token.js";
import Session from "../models/session.model.js";
import { HttpError } from "../middlewares/errors.js";
import { findGoogleAccount, publicUser } from "../services/accounts.js";
import { verifyGoogleToken } from "../services/firebase.service.js";

export function authHandlers({ verifyToken = verifyGoogleToken, findAccount = findGoogleAccount, sessions = Session } = {}) {
  return {
    async googleAuth(req, res) {
      const { idToken } = req.body || {};
      if (typeof idToken !== "string" || !idToken || idToken.length > 8192) {
        throw new HttpError(400, "A Firebase ID token is required.");
      }
      const user = await findAccount(await verifyToken(idToken));
      const { id, token, expiresAt } = createSessionToken(user._id);
      await sessions.create({ _id: id, userId: user._id, expiresAt });
      res.cookie("token", token, { ...sessionCookieOptions(), maxAge: sessionDuration * 1000 });
      res.json(publicUser(user));
    },
    async logOut(req, res) {
      if (req.sessionId) await sessions.deleteOne({ _id: req.sessionId, userId: req.userId });
      res.clearCookie("token", sessionCookieOptions());
      res.sendStatus(204);
    },
  };
}
