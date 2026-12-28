import { rateLimit } from "express-rate-limit";
import { HttpError } from "./errors.js";

export function requestLimit(limit, keyGenerator) {
  return rateLimit({
    windowMs: 60_000,
    limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    ...(keyGenerator && { keyGenerator }),
    handler: (req, res) => res.status(429).json({ message: "Too many requests. Please retry shortly." }),
  });
}

export function concurrentRequests(maximum, perUser) {
  let active = 0;
  const users = new Map();
  return (req, res, next) => {
    const count = users.get(req.userId) || 0;
    if (active >= maximum || count >= perUser) throw new HttpError(429, "Too many active requests. Please retry shortly.");
    active++;
    users.set(req.userId, count + 1);
    // Keep the slot until the controller completes, even when the connection closes early.
    req.releaseWorkSlot = () => {
      if (!req.releaseWorkSlot) return;
      delete req.releaseWorkSlot;
      active--;
      const remaining = users.get(req.userId) - 1;
      if (remaining) users.set(req.userId, remaining);
      else users.delete(req.userId);
    };
    next();
  };
}

export const authenticatedLimit = (limit) => requestLimit(limit, (req) => req.userId);

export function limitedWork(handler, ...middleware) {
  return [
    ...middleware,
    async (req, res) => {
      try {
        await handler(req, res);
      } finally {
        req.releaseWorkSlot?.();
      }
    },
  ];
}
