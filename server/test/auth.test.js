import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import express from "express";
import cookieParser from "cookie-parser";
import { createAuthRouter } from "../routes/auth.route.js";
import { authenticate } from "../middlewares/isAuth.js";
import { handleError, HttpError } from "../middlewares/errors.js";
import { trustedOrigin } from "../middlewares/trustedOrigin.js";
import { findGoogleAccount } from "../services/accounts.js";
import { findOwnedInterview } from "../services/interviews.js";

const origin = "https://example.test";
const userId = "507f1f77bcf86cd799439011";
const user = { _id: userId, name: "Example", email: "example@gmail.com", credits: 100, firebaseUid: "uid" };
const claims = { uid: "uid", email: user.email, email_verified: true, firebase: { sign_in_provider: "google.com" } };
const records = new Map();
const sessions = {
  async create(record) { records.set(record._id, record); },
  async exists(query) {
    const record = records.get(query._id);
    return record?.userId === query.userId && record.expiresAt > query.expiresAt.$gt;
  },
  async deleteOne(query) { records.delete(query._id); },
};
let server;
let baseUrl;

before(async () => {
  process.env.JWT_SECRET = "test-secret-for-http-auth-verification-only";
  process.env.NODE_ENV = "production";
  const app = express();
  app.use(express.json(), cookieParser(), trustedOrigin(origin));
  app.use("/auth", createAuthRouter({
    sessions,
    async verifyToken(token) {
      if (token !== "verified-token") throw new HttpError(401, "Invalid token.");
      return claims;
    },
    async findAccount(verifiedClaims) {
      assert.deepEqual(verifiedClaims, claims);
      return user;
    },
  }));
  app.get("/protected", authenticate({ sessions }), (req, res) => res.json({ userId: req.userId }));
  app.use(handleError);
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(() => server?.close());

function post(path, body, headers = {}) {
  return fetch(baseUrl + path, {
    method: "POST", headers: { "Content-Type": "application/json", Origin: origin, ...headers },
    body: JSON.stringify(body),
  });
}

test("login rejects unverified identity and checks the request origin", async () => {
  assert.equal((await post("/auth/google", { name: user.name, email: user.email })).status, 400);
  assert.equal((await post("/auth/google", { idToken: "invalid" })).status, 401);
  assert.equal((await post("/auth/google", { idToken: "verified-token" }, { Origin: "https://other.test" })).status, 403);
});

test("new sessions project public fields and logout invalidates the issued token", async () => {
  const login = await post("/auth/google", { idToken: "verified-token" });
  assert.equal(login.status, 200);
  assert.deepEqual(await login.json(), { _id: userId, name: user.name, email: user.email, credits: 100 });
  const cookie = login.headers.get("set-cookie");
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /Secure/);
  assert.match(cookie, /SameSite=Lax/);
  const headers = { Cookie: cookie.split(";")[0] };
  assert.equal((await fetch(baseUrl + "/protected", { headers })).status, 200);
  assert.equal((await fetch(baseUrl + "/protected")).status, 401);
  assert.equal((await fetch(baseUrl + "/auth/logout", { headers })).status, 404);
  assert.equal((await post("/auth/logout", {}, headers)).status, 204);
  assert.equal((await fetch(baseUrl + "/protected", { headers })).status, 401);
});

test("legacy link preserves the account and rejects ambiguous or external ownership", async () => {
  const legacy = { ...user, firebaseUid: undefined, credits: 300 };
  let matches = [legacy];
  const users = {
    async findOne() { return null; },
    find() { return { collation: () => ({ limit: async () => matches }) }; },
    async findOneAndUpdate(filter, update) {
      assert.deepEqual(filter, { _id: userId, email: user.email, firebaseUid: null });
      return { ...legacy, ...update.$set };
    },
  };
  assert.deepEqual(await findGoogleAccount(claims, users), { ...legacy, firebaseUid: "uid" });
  await assert.rejects(findGoogleAccount({ ...claims, email: "user@example.test" }, users), { status: 409 });
  await assert.rejects(findGoogleAccount({ ...claims, email_verified: false }, users), { status: 401 });
  matches = [legacy, { ...legacy, _id: "other" }];
  await assert.rejects(findGoogleAccount(claims, users), { status: 409 });
});

test("interview queries require the owner and validate IDs before querying", async () => {
  const interviewId = "507f1f77bcf86cd799439012";
  const interview = { _id: interviewId, userId };
  const model = { async findOne(filter) {
    assert.equal(filter._id, interviewId);
    return filter.userId === userId ? interview : null;
  } };
  assert.equal(await findOwnedInterview(interviewId, userId, model), interview);
  await assert.rejects(findOwnedInterview(interviewId, "other", model), { status: 404 });
  await assert.rejects(findOwnedInterview({ _id: interviewId }, userId, model), { status: 400 });
});
