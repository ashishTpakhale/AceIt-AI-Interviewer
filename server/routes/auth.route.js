import { Router } from "express";
import { authHandlers } from "../controllers/auth.controller.js";
import { authenticate } from "../middlewares/isAuth.js";
import { requestLimit } from "../middlewares/limits.js";

export function createAuthRouter(dependencies) {
  const router = Router();
  const { googleAuth, logOut } = authHandlers(dependencies);
  router.post("/google", requestLimit(15), googleAuth);
  router.post("/logout", authenticate({ sessions: dependencies?.sessions, optional: true }), logOut);
  return router;
}

export default createAuthRouter();
