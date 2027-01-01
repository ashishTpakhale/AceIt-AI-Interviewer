import { Router } from "express";
import isAuth from "../middlewares/isAuth.js";
import { paymentHandlers } from "../controllers/payment.controller.js";
import { authenticatedLimit, concurrentRequests, limitedWork } from "../middlewares/limits.js";

export function createPaymentRouter(provider, authenticate = isAuth, options) {
  const router = Router();
  const handlers = paymentHandlers(provider, options);
  const work = concurrentRequests(24, 3);
  router.get("/plans", handlers.listPlans);
  router.get("/pending", authenticate, authenticatedLimit(30), handlers.getPendingOrder);
  router.post("/recover", authenticate, authenticatedLimit(12), ...limitedWork(handlers.recoverOrder, work));
  router.post("/order", authenticate, authenticatedLimit(12), ...limitedWork(handlers.createOrder, work));
  router.post("/verify", authenticate, authenticatedLimit(15), ...limitedWork(handlers.verifyPayment, work));
  return router;
}
