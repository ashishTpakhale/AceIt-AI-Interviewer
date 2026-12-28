import { HttpError } from "./errors.js";

export function trustedOrigin(origin) {
  return (req, res, next) => {
    if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
    if (req.get("Origin") !== origin) throw new HttpError(403, "Untrusted request origin.");
    next();
  };
}
