import assert from "node:assert/strict";
import { test } from "node:test";
import { once } from "node:events";
import { createHmac, generateKeyPairSync } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readConfig } from "../config/runtime.js";
import { createApp } from "../app.js";
import { validateFirebaseServiceAccount } from "../services/firebase.service.js";

const env = {
  MONGODB_URL: "mongodb://127.0.0.1:27845/", JWT_SECRET: "long-development-test-secret-only",
  FIREBASE_PROJECT_ID: "project-demo", RAZORPAY_MODE: "test", RAZORPAY_ACCOUNT_ID: "acc_Local123",
  RAZORPAY_KEY_ID: "rzp_test_Local123", RAZORPAY_KEY_SECRET: "test-api-key-secret",
  RAZORPAY_WEBHOOK_SECRET: "test-webhook-separate-signing-secret", OPENROUTER_API_KEY: "test-ai-key",
};

test("validates required configuration and agrees on the development port", () => {
  assert.deepEqual(readConfig(env), {
    port: 8000, origin: "http://localhost:5173", production: false, proxyHops: 0,
    firebaseAuthOrigin: "https://project-demo.firebaseapp.com",
    payment: { mode: "test", keyId: env.RAZORPAY_KEY_ID, accountId: env.RAZORPAY_ACCOUNT_ID, checkout: "public", pilotUserId: undefined },
  });
  assert.throws(() => readConfig({ ...env, JWT_SECRET: "short" }), /JWT_SECRET/);
  assert.throws(() => readConfig({ ...env, JWT_SECRET: "replace_with_a_random_secret_at_least_32_characters" }), /JWT_SECRET/);
  assert.throws(() => readConfig({ ...env, OPENROUTER_API_KEY: "" }), /SARVAM_API_KEY/);
  assert.throws(() => readConfig({ ...env, PORT: "no" }), /PORT/);
  for (const key of ["MONGODB_URL", "JWT_SECRET", "FIREBASE_PROJECT_ID", "RAZORPAY_KEY_ID",
    "RAZORPAY_KEY_SECRET", "RAZORPAY_WEBHOOK_SECRET"]) {
    assert.throws(() => readConfig({ ...env, [key]: "" }), new RegExp(key));
  }
});

test("uses Render's assigned port and HTTPS origin with an optional canonical domain", () => {
  const render = {
    ...env, NODE_ENV: "production", RENDER: "true", PORT: "10000", TRUST_PROXY_HOPS: "1",
    RENDER_EXTERNAL_URL: "https://aceit-example.onrender.com",
    GOOGLE_APPLICATION_CREDENTIALS: "/etc/secrets/firebase-service-account.json",
  };
  const config = readConfig(render);
  assert.equal(config.port, 10000);
  assert.equal(config.origin, render.RENDER_EXTERNAL_URL);
  assert.equal(config.proxyHops, 1);
  assert.equal(readConfig({ ...render, CLIENT_ORIGIN: "https://app.example.test" }).origin, "https://app.example.test");
  assert.throws(() => readConfig({ ...render, NODE_ENV: "" }), /NODE_ENV/);
  assert.throws(() => readConfig({ ...render, GOOGLE_APPLICATION_CREDENTIALS: "" }), /GOOGLE_APPLICATION_CREDENTIALS/);
  assert.throws(() => readConfig({ ...render, VITE_FIREBASE_PROJECT_ID: "other-project" }), /project IDs must match/);
  assert.throws(() => readConfig({ ...render, VITE_FIREBASE_AUTH_DOMAIN: "https://bad-host.test" }), /hostname/);
});

test("requires an exact HTTPS origin, valid proxy configuration and real Firebase verification in production", () => {
  const production = { ...env, NODE_ENV: "production", CLIENT_ORIGIN: "https://example.test", TRUST_PROXY_HOPS: "1" };
  assert.equal(readConfig(production).proxyHops, 1);
  assert.throws(() => readConfig({ ...production, TRUST_PROXY_HOPS: "true" }), /TRUST_PROXY_HOPS/);
  assert.throws(() => readConfig({ ...production, CLIENT_ORIGIN: "https://example.test/path" }), /CLIENT_ORIGIN/);
  assert.throws(() => readConfig({ ...production, CLIENT_ORIGIN: "http://example.test" }), /CLIENT_ORIGIN/);
  assert.throws(() => readConfig({ ...production, FIREBASE_AUTH_EMULATOR_HOST: "localhost:9099" }), /emulator/);
});

test("the Test Mode restriction rejects live Razorpay keys at startup", () => {
  const release = { ...env, RAZORPAY_TEST_MODE_ONLY: "true", RAZORPAY_KEY_ID: "rzp_test_Local123" };
  assert.doesNotThrow(() => readConfig(release));
  assert.throws(() => readConfig({ ...release, RAZORPAY_KEY_ID: "rzp_live_Local123" }), /RAZORPAY_MODE/);
  const live = { ...release, RAZORPAY_MODE: "live", RAZORPAY_ENABLE_LIVE: "true", RAZORPAY_KEY_ID: "rzp_live_Local123",
    NODE_ENV: "production", CLIENT_ORIGIN: "https://example.test" };
  assert.throws(() => readConfig(live), /Test Mode lock/);
  assert.throws(() => readConfig({ ...live, RAZORPAY_TEST_MODE_ONLY: "false", RAZORPAY_ENABLE_LIVE: "" }), /ENABLE_LIVE/);
  assert.throws(() => readConfig({ ...live, RAZORPAY_TEST_MODE_ONLY: "false", NODE_ENV: "development" }), /production/);
  assert.equal(readConfig({ ...live, RAZORPAY_TEST_MODE_ONLY: "false" }).payment.mode, "live");
  const pilot = { ...live, RAZORPAY_TEST_MODE_ONLY: "false", RAZORPAY_CHECKOUT_ACCESS: "pilot" };
  assert.equal(readConfig({ ...pilot, RAZORPAY_CHECKOUT_ACCESS: undefined }).payment.checkout, "closed");
  assert.throws(() => readConfig(pilot), /RAZORPAY_PILOT_USER_ID/);
  assert.equal(readConfig({ ...pilot, RAZORPAY_PILOT_USER_ID: "0123456789abcdef01234567" }).payment.checkout, "pilot");
  assert.throws(() => readConfig({ ...env, RAZORPAY_MODE: "" }), /RAZORPAY_MODE/);
  assert.throws(() => readConfig({ ...env, RAZORPAY_ACCOUNT_ID: "invalid" }), /RAZORPAY_ACCOUNT_ID/);
  assert.throws(() => readConfig({ ...env, RAZORPAY_WEBHOOK_SECRET: env.JWT_SECRET }), /RAZORPAY_WEBHOOK_SECRET/);
});

test("validates the Render service-account file and project without contacting Firebase", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "aceit-firebase-file-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, "firebase-service-account.json");
  const { privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  const account = {
    type: "service_account", project_id: env.FIREBASE_PROJECT_ID,
    client_email: "smoke@example.test", private_key: privateKey,
  };
  await assert.rejects(validateFirebaseServiceAccount(path, env.FIREBASE_PROJECT_ID), /service-account JSON/);
  await writeFile(path, JSON.stringify(account));
  await validateFirebaseServiceAccount(path, env.FIREBASE_PROJECT_ID);
  await assert.rejects(validateFirebaseServiceAccount(path, "wrong-project"), /service-account JSON/);
  await writeFile(path, JSON.stringify({ ...account, private_key: "invalid key" }));
  await assert.rejects(validateFirebaseServiceAccount(path, env.FIREBASE_PROJECT_ID), /service-account JSON/);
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

test("production serves the SPA, media, and API on one origin with separate cache and security policies", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "aceit-frontend-test-"));
  await mkdir(join(directory, "assets"));
  const index = "<!doctype html><html><body>AceIt smoke fixture</body></html>";
  await writeFile(join(directory, "index.html"), index);
  await writeFile(join(directory, "assets", "fixture-hash.mp4"), "fake video");
  const config = readConfig({
    ...env, NODE_ENV: "production", CLIENT_ORIGIN: "https://example.test", TRUST_PROXY_HOPS: "1",
    VITE_FIREBASE_AUTH_DOMAIN: "auth.example.test",
  });
  const app = createApp(config, () => true, directory);
  app.get("/proxy-test", (req, res) => res.json({ ip: req.ip, secure: req.secure }));
  const server = app.listen(0, "127.0.0.1");
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  });
  await once(server, "listening");
  const url = `http://127.0.0.1:${server.address().port}`;
  for (const path of ["/", "/index.html", "/interview", "/report/507f1f77bcf86cd799439011"]) {
    const page = await fetch(url + path, { headers: { Accept: "text/html" } });
    assert.equal(page.status, 200);
    assert.equal(await page.text(), index);
    assert.equal(page.headers.get("Cache-Control"), "no-cache");
    assert.equal(page.headers.get("Cross-Origin-Opener-Policy"), "same-origin-allow-popups");
    const csp = page.headers.get("Content-Security-Policy");
    assert.match(csp, /script-src [^;]*https:\/\/checkout\.razorpay\.com/);
    assert.match(csp, /frame-src [^;]*https:\/\/auth\.example\.test/);
    assert.match(csp, /connect-src [^;]*https:\/\/securetoken\.googleapis\.com/);
  }
  const asset = await fetch(url + "/assets/fixture-hash.mp4", { headers: { Range: "bytes=0-3" } });
  assert.equal(asset.status, 206);
  assert.equal(await asset.text(), "fake");
  assert.match(asset.headers.get("Cache-Control"), /immutable/);
  for (const path of ["/assets/missing", "/missing.js", "/.env"]) {
    assert.equal((await fetch(url + path, { headers: { Accept: "text/html" } })).status, 404);
  }
  const missingApi = await fetch(url + "/api/missing", { headers: { Accept: "text/html" } });
  assert.equal(missingApi.status, 404);
  assert.deepEqual(await missingApi.json(), { message: "API route not found." });
  const api = await fetch(url + "/api/payment/plans");
  assert.equal(api.headers.get("Cross-Origin-Opener-Policy"), "same-origin");
  assert.equal(api.headers.get("Cache-Control"), "no-store");
  const proxy = await fetch(url + "/proxy-test", { headers: {
    Accept: "application/json", "X-Forwarded-For": "198.51.100.2, 203.0.113.4", "X-Forwarded-Proto": "https",
  } });
  assert.deepEqual(await proxy.json(), { ip: "203.0.113.4", secure: true });
});

test("production webhook validates the raw signed body without a browser Origin", async (t) => {
  const prior = process.env.RAZORPAY_WEBHOOK_SECRET;
  const secret = "local-webhook-verification-fixture";
  process.env.RAZORPAY_WEBHOOK_SECRET = secret;
  const server = createApp(readConfig({ ...env, NODE_ENV: "production", CLIENT_ORIGIN: "https://example.test" }), () => true)
    .listen(0, "127.0.0.1");
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    if (prior === undefined) delete process.env.RAZORPAY_WEBHOOK_SECRET;
    else process.env.RAZORPAY_WEBHOOK_SECRET = prior;
  });
  await once(server, "listening");
  const body = '{ "event": "payment.authorized", "account_id": "acc_Local123" }';
  const signature = createHmac("sha256", secret).update(body).digest("hex");
  const post = (payload, signed = signature) => fetch(`http://127.0.0.1:${server.address().port}/api/payment/webhook`, {
    method: "POST", body: payload, headers: { "Content-Type": "application/json", "X-Razorpay-Signature": signed },
  });
  assert.equal((await post(body)).status, 204);
  assert.equal((await post('{"event":"payment.authorized","account_id":"acc_Local123"}')).status, 400);
  const otherAccount = body.replace("acc_Local123", "acc_Different");
  assert.equal((await post(otherAccount, createHmac("sha256", secret).update(otherAccount).digest("hex"))).status, 400);
});
