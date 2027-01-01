import express from "express";
import cookieParser from "cookie-parser";
import cors from "cors";
import helmet from "helmet";
import authRouter from "./routes/auth.route.js";
import userRouter from "./routes/user.route.js";
import interviewRouter from "./routes/interview.route.js";
import { createPaymentRouter } from "./routes/payment.route.js";
import { paymentHandlers } from "./controllers/payment.controller.js";
import { handleError } from "./middlewares/errors.js";
import { trustedOrigin } from "./middlewares/trustedOrigin.js";
import { concurrentRequests, limitedWork, requestLimit } from "./middlewares/limits.js";
import { serveFrontend } from "./config/frontend.js";

export function createApp(config, isReady, clientDirectory, paymentProvider) {
  const app = express();
  app.set("trust proxy", config.proxyHops || false);
  app.set("query parser", "simple");
  app.use(helmet({ strictTransportSecurity: config.production ? undefined : false }));
  app.get("/healthz", (req, res) => res.set("Cache-Control", "no-store").sendStatus(200));
  app.get("/readyz", (req, res) => res.set("Cache-Control", "no-store").sendStatus(isReady() ? 200 : 503));
  app.use(cors({
    origin: (origin, done) => done(null, origin === config.origin),
    credentials: true, exposedHeaders: ["X-Next-Cursor"],
  }));
  app.use("/api", (req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (!isReady()) return res.status(503).json({ message: "The API is temporarily unavailable." });
    next();
  });
  app.post("/api/payment/webhook", requestLimit(300),
    express.raw({ type: "application/json", limit: "128kb", inflate: false }),
    ...limitedWork(paymentHandlers(paymentProvider, config.payment).webhook, concurrentRequests(24, 24)));
  app.use("/api", requestLimit(180), trustedOrigin(config.origin), express.json({ limit: "64kb" }), cookieParser());
  app.use("/api/auth", authRouter);
  app.use("/api/user", userRouter);
  app.use("/api/interview", interviewRouter);
  app.use("/api/payment", createPaymentRouter(paymentProvider, undefined, config.payment));
  app.use("/api", (req, res) => res.status(404).json({ message: "API route not found." }));
  if (config.production && clientDirectory) serveFrontend(app, clientDirectory, config.firebaseAuthOrigin);
  app.use(handleError);
  return app;
}
