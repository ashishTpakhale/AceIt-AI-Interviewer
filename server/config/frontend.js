import express from "express";
import helmet from "helmet";
import { extname, join } from "node:path";

export function serveFrontend(app, directory, firebaseAuthOrigin) {
  const checkout = "https://checkout.razorpay.com";
  const razorpayApi = "https://api.razorpay.com";
  const razorpayCdn = "https://cdn.razorpay.com";
  const googleAccounts = "https://accounts.google.com";
  const googleApi = "https://apis.google.com";
  const google = "https://www.google.com";
  app.use(helmet.contentSecurityPolicy({
    directives: {
      scriptSrc: ["'self'", googleApi, google, "https://www.gstatic.com", checkout, razorpayCdn],
      connectSrc: [
        "'self'", firebaseAuthOrigin, googleApi, googleAccounts, google,
        "https://identitytoolkit.googleapis.com", "https://securetoken.googleapis.com",
        "https://recaptchaenterprise.googleapis.com", checkout, razorpayApi, razorpayCdn,
        "https://lumberjack.razorpay.com",
      ],
      frameSrc: [firebaseAuthOrigin, googleAccounts, google, "https://recaptcha.google.com", checkout, razorpayApi],
      formAction: ["'self'", checkout, razorpayApi],
      imgSrc: ["'self'", "data:", razorpayCdn],
      styleSrc: ["'self'", "'unsafe-inline'"],
    },
  }));
  app.use(helmet.crossOriginOpenerPolicy({ policy: "same-origin-allow-popups" }));
  app.use("/assets", express.static(join(directory, "assets"), {
    index: false, redirect: false, immutable: true, maxAge: "1y",
  }), (req, res) => res.sendStatus(404));
  app.use(express.static(directory, {
    index: false, redirect: false, setHeaders: (res) => res.setHeader("Cache-Control", "no-cache"),
  }));
  app.get("/{*path}", (req, res, next) => {
    if (!req.accepts("html") || extname(req.path) ||
        req.path.split("/").some((part) => part.startsWith("."))) return next();
    res.set("Cache-Control", "no-cache");
    res.sendFile("index.html", { root: directory });
  });
}
