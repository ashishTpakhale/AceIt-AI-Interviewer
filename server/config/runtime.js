function integer(value, name, maximum) {
  if (!/^\d+$/.test(value) || Number(value) > maximum) {
    throw new Error(`${name} must be an integer between 0 and ${maximum}.`);
  }
  return Number(value);
}

export function readConfig(env = process.env) {
  const production = env.NODE_ENV === "production";
  const required = ["MONGODB_URL", "JWT_SECRET", "FIREBASE_PROJECT_ID", "RAZORPAY_KEY_ID",
    "RAZORPAY_KEY_SECRET", "RAZORPAY_WEBHOOK_SECRET"];
  if (production) required.push("CLIENT_ORIGIN");
  const missing = required.filter((key) => !env[key]?.trim());
  if (!env.SARVAM_API_KEY?.trim() && !env.OPENROUTER_API_KEY?.trim()) missing.push("SARVAM_API_KEY or OPENROUTER_API_KEY");
  if (missing.length) throw new Error(`Missing configuration: ${missing.join(", ")}.`);
  if (env.JWT_SECRET.length < 32 || env.JWT_SECRET === "replace_with_a_random_secret_at_least_32_characters") {
    throw new Error("JWT_SECRET must be a generated secret of at least 32 characters.");
  }
  if (!/^mongodb(?:\+srv)?:\/\//i.test(env.MONGODB_URL)) throw new Error("MONGODB_URL must be a MongoDB URI.");
  const origin = env.CLIENT_ORIGIN || "http://localhost:5173";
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
  const port = integer(env.PORT || "8000", "PORT", 65535);
  if (!port) throw new Error("PORT must be greater than zero.");
  return { port, origin, production, proxyHops: integer(env.TRUST_PROXY_HOPS || "0", "TRUST_PROXY_HOPS", 10) };
}
