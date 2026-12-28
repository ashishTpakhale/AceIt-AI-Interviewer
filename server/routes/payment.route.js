import { Router } from "express";
import isAuth from "../middlewares/isAuth.js";
import { paymentHandlers } from "../controllers/payment.controller.js";

export function createPaymentRouter(provider, authenticate = isAuth) {
  const router = Router();
  const handlers = paymentHandlers(provider);
  router.get("/plans", handlers.listPlans);
  router.get("/pending", authenticate, handlers.getPendingOrder);
  router.post("/order", authenticate, handlers.createOrder);
  router.post("/verify", authenticate, handlers.verifyPayment);
  return router;
}

export default createPaymentRouter();
