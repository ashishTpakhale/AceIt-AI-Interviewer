import assert from "node:assert/strict";
import { test } from "node:test";
import { once } from "node:events";
import { readConfig } from "../config/runtime.js";
import { createApp } from "../app.js";

const env = {
  MONGODB_URL: "mongodb://127.0.0.1:27845/", JWT_SECRET: "long-development-test-secret-only",
  FIREBASE_PROJECT_ID: "project-demo", RAZORPAY_KEY_ID: "test-id", RAZORPAY_KEY_SECRET: "test-key",
  RAZORPAY_WEBHOOK_SECRET: "test-webhook", OPENROUTER_API_KEY: "test-ai-key",
};

test("validates required configuration and agrees on the development port", () => {
  assert.deepEqual(readConfig(env), { port: 8000, origin: "http://localhost:5173", production: false, proxyHops: 0 });
  assert.throws(() => readConfig({ ...env, JWT_SECRET: "short" }), /JWT_SECRET/);
  assert.throws(() => readConfig({ ...env, JWT_SECRET: "replace_with_a_random_secret_at_least_32_characters" }), /JWT_SECRET/);
  assert.throws(() => readConfig({ ...env, OPENROUTER_API_KEY: "" }), /SARVAM_API_KEY/);
  assert.throws(() => readConfig({ ...env, PORT: "no" }), /PORT/);
});

test("requires an exact HTTPS origin, valid proxy configuration and real Firebase verification in production", () => {
  const production = { ...env, NODE_ENV: "production", CLIENT_ORIGIN: "https://example.test", TRUST_PROXY_HOPS: "1" };
  assert.equal(readConfig(production).proxyHops, 1);
  assert.throws(() => readConfig({ ...production, TRUST_PROXY_HOPS: "true" }), /TRUST_PROXY_HOPS/);
  assert.throws(() => readConfig({ ...production, CLIENT_ORIGIN: "https://example.test/path" }), /CLIENT_ORIGIN/);
  assert.throws(() => readConfig({ ...production, CLIENT_ORIGIN: "http://example.test" }), /CLIENT_ORIGIN/);
  assert.throws(() => readConfig({ ...production, FIREBASE_AUTH_EMULATOR_HOST: "localhost:9099" }), /emulator/);
});

test("health, readiness and CORS reflect the API's deployment configuration", async (t) => {
  let ready = false;
  const baseConfig = readConfig(env);
  const server = createApp(baseConfig, () => ready).listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const url = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await fetch(url + "/healthz")).status, 200);
  assert.equal((await fetch(url + "/readyz")).status, 503);
  assert.equal((await fetch(url + "/api/payment/plans")).status, 503);
  ready = true;
  assert.equal((await fetch(url + "/readyz")).status, 200);
  const plans = await fetch(url + "/api/payment/plans", { headers: { Origin: baseConfig.origin } });
  assert.equal(plans.status, 200);
  assert.equal(plans.headers.get("Access-Control-Allow-Origin"), baseConfig.origin);
  assert.equal(plans.headers.get("Cache-Control"), "no-store");
  assert.equal(plans.headers.get("X-Content-Type-Options"), "nosniff");
  const untrusted = await fetch(url + "/api/auth/google", {
    method: "POST", headers: { "Content-Type": "application/json", Origin: "https://other.test" }, body: "{}",
  });
  assert.equal(untrusted.status, 403);
  assert.equal(untrusted.headers.get("Access-Control-Allow-Origin"), null);
});
