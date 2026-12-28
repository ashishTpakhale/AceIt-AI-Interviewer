import { Router } from "express";
import { authHandlers } from "../controllers/auth.controller.js";
import { authenticate } from "../middlewares/isAuth.js";

export function createAuthRouter(dependencies) {
  const router = Router();
  const { googleAuth, logOut } = authHandlers(dependencies);
  router.post("/google", googleAuth);
  router.post("/logout", authenticate({ sessions: dependencies?.sessions, optional: true }), logOut);
  return router;
}

export default createAuthRouter();
