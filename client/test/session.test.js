import assert from "node:assert/strict";
import { test } from "node:test";
import api from "../src/utils/api.js";
import store from "../src/redux/store.js";
import { setUserData } from "../src/redux/userSlice.js";

test("an expired session is cleared and a stale response cannot update a newer session", async (t) => {
  const adapter = api.defaults.adapter;
  t.after(() => { api.defaults.adapter = adapter; });
  const begun = Promise.withResolvers();
  const finished = Promise.withResolvers();
  store.dispatch(setUserData({ _id: "previous-user" }));
  api.defaults.adapter = async (config) => {
    begun.resolve();
    await finished.promise;
    return { data: { private: "previous-user" }, status: 200, config };
  };
  const request = api.get("/api/interview/active");
  await begun.promise;
  store.dispatch(setUserData({ _id: "current-user" }));
  finished.resolve();
  await assert.rejects(request, { code: "ERR_CANCELED" });
  assert.equal(store.getState().user.userData._id, "current-user");

  api.defaults.adapter = async (config) => {
    throw Object.assign(new Error("Session expired"), { config, response: { status: 401 } });
  };
  await assert.rejects(api.get("/api/interview/active"), /Session expired/);
  assert.equal(store.getState().user.userData, null);
  assert.equal(store.getState().user.status, "anonymous");
});
