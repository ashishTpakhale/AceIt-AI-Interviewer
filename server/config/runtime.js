function integer(value, name, maximum) {
  if (!/^\d+$/.test(value) || Number(value) > maximum) {
    throw new Error(`${name} must be an integer between 0 and ${maximum}.`);
  }
  return Number(value);
}

export function readConfig(env = process.env) {
  const production = env.NODE_ENV === "production";
  const render = env.RENDER === "true";
  if (render && !production) throw new Error("NODE_ENV must be production on Render.");
  const required = ["MONGODB_URL", "JWT_SECRET", "FIREBASE_PROJECT_ID", "RAZORPAY_KEY_ID",
    "RAZORPAY_KEY_SECRET", "RAZORPAY_WEBHOOK_SECRET", "RAZORPAY_MODE", "RAZORPAY_ACCOUNT_ID"];
  const missing = required.filter((key) => !env[key]?.trim());
  const configuredOrigin = env.CLIENT_ORIGIN || (production && env.RENDER_EXTERNAL_URL);
  if (production && !configuredOrigin) missing.push("CLIENT_ORIGIN or RENDER_EXTERNAL_URL");
  if (production && render && !env.GOOGLE_APPLICATION_CREDENTIALS?.trim()) missing.push("GOOGLE_APPLICATION_CREDENTIALS");
  if (!env.SARVAM_API_KEY?.trim() && !env.OPENROUTER_API_KEY?.trim()) missing.push("SARVAM_API_KEY or OPENROUTER_API_KEY");
  if (missing.length) throw new Error(`Missing configuration: ${missing.join(", ")}.`);
  if (env.JWT_SECRET.length < 32 || env.JWT_SECRET === "replace_with_a_random_secret_at_least_32_characters") {
    throw new Error("JWT_SECRET must be a generated secret of at least 32 characters.");
  }
  if (!/^mongodb(?:\+srv)?:\/\//i.test(env.MONGODB_URL)) throw new Error("MONGODB_URL must be a MongoDB URI.");
  const mode = env.RAZORPAY_MODE;
  const checkout = env.RAZORPAY_CHECKOUT_ACCESS ?? (mode === "live" ? "closed" : "public");
  const pilotUserId = env.RAZORPAY_PILOT_USER_ID;
  if (!["closed", "pilot", "public"].includes(checkout)) {
    throw new Error("RAZORPAY_CHECKOUT_ACCESS must be closed, pilot, or public.");
  }
  if (checkout === "pilot" && (mode !== "live" || !/^[a-f0-9]{24}$/.test(pilotUserId ?? ""))) {
    throw new Error("Pilot checkout requires live mode and a canonical RAZORPAY_PILOT_USER_ID.");
  }
  for (const key of ["RAZORPAY_ENABLE_LIVE", "RAZORPAY_TEST_MODE_ONLY"]) {
    if (env[key] && !["true", "false"].includes(env[key])) throw new Error(`${key} must be true or false.`);
  }
  if (!["test", "live"].includes(mode)) throw new Error("RAZORPAY_MODE must be test or live.");
  if (mode === "live" && (!production || env.RAZORPAY_ENABLE_LIVE !== "true" || env.RAZORPAY_TEST_MODE_ONLY === "true")) {
    throw new Error("Live Razorpay requires production, RAZORPAY_ENABLE_LIVE=true, and the Test Mode lock off.");
  }
  if (!new RegExp(`^rzp_${mode}_[A-Za-z0-9]+$`).test(env.RAZORPAY_KEY_ID)) {
    throw new Error("RAZORPAY_KEY_ID does not match RAZORPAY_MODE.");
  }
  if (!/^acc_[A-Za-z0-9]+$/.test(env.RAZORPAY_ACCOUNT_ID)) {
    throw new Error("RAZORPAY_ACCOUNT_ID must be the Razorpay merchant account ID.");
  }
  if (!/^[!-~]{12,}$/.test(env.RAZORPAY_KEY_SECRET) || /^your_|^replace/i.test(env.RAZORPAY_KEY_SECRET)) {
    throw new Error("RAZORPAY_KEY_SECRET must be a valid provider API secret.");
  }
  if (!/^[!-~]{24,}$/.test(env.RAZORPAY_WEBHOOK_SECRET) ||
      /^your_|^replace/i.test(env.RAZORPAY_WEBHOOK_SECRET) ||
      [env.RAZORPAY_KEY_SECRET, env.JWT_SECRET].includes(env.RAZORPAY_WEBHOOK_SECRET)) {
    throw new Error("RAZORPAY_WEBHOOK_SECRET must be a separate generated secret of at least 24 characters.");
  }
  const origin = configuredOrigin || "http://localhost:5173";
  let parsedOrigin;
  try {
    parsedOrigin = new URL(origin);
  } catch {
    throw new Error("CLIENT_ORIGIN must be an HTTP or HTTPS origin.");
  }
  if (parsedOrigin.origin !== origin || !["http:", "https:"].includes(parsedOrigin.protocol) ||
      (production && parsedOrigin.protocol !== "https:")) {
    throw new Error("CLIENT_ORIGIN must contain only the scheme and host and use HTTPS in production.");
  }
  const sameSite = env.COOKIE_SAME_SITE || "lax";
  if (!["lax", "none"].includes(sameSite) || (sameSite === "none" && !production)) {
    throw new Error("COOKIE_SAME_SITE must be lax, or none with production HTTPS.");
  }
  if (production && env.FIREBASE_AUTH_EMULATOR_HOST) throw new Error("Firebase Auth emulator is forbidden in production.");
  const authDomain = env.VITE_FIREBASE_AUTH_DOMAIN || `${env.FIREBASE_PROJECT_ID}.firebaseapp.com`;
  if (production && !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9]+$/i.test(authDomain)) {
    throw new Error("VITE_FIREBASE_AUTH_DOMAIN must be a hostname.");
  }
  if (production && env.VITE_FIREBASE_PROJECT_ID && env.VITE_FIREBASE_PROJECT_ID !== env.FIREBASE_PROJECT_ID) {
    throw new Error("The browser and server Firebase project IDs must match.");
  }
  const port = integer(env.PORT || "8000", "PORT", 65535);
  if (!port) throw new Error("PORT must be greater than zero.");
  return {
    port, origin, production, firebaseAuthOrigin: `https://${authDomain.toLowerCase()}`,
    payment: { mode, keyId: env.RAZORPAY_KEY_ID, accountId: env.RAZORPAY_ACCOUNT_ID, checkout, pilotUserId },
    proxyHops: integer(env.TRUST_PROXY_HOPS || "0", "TRUST_PROXY_HOPS", 10),
  };
}
