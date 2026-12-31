import assert from "node:assert/strict";
import test from "node:test";
import { loadRazorpayCheckout } from "../src/utils/razorpayCheckout.js";

test("loads checkout on demand, shares concurrent requests, and retries a failed script", async (t) => {
  const scripts = [];
  const browser = {};

  class Script extends EventTarget {
    remove() {
      this.removed = true;
    }
  }

  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  t.after(() => {
    if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
    else delete globalThis.window;
    if (originalDocument) Object.defineProperty(globalThis, "document", originalDocument);
    else delete globalThis.document;
  });
  globalThis.window = browser;
  globalThis.document = {
    createElement: (tag) => {
      assert.equal(tag, "script");
      return new Script();
    },
    head: { append: (script) => scripts.push(script) },
  };

  const first = loadRazorpayCheckout();
  assert.equal(loadRazorpayCheckout(), first);
  assert.equal(scripts.length, 1);
  assert.equal(scripts[0].src, "https://checkout.razorpay.com/v1/checkout.js");

  scripts[0].dispatchEvent(new Event("error"));
  await assert.rejects(first, /Checkout failed to load/);
  assert.equal(scripts[0].removed, true);

  const retry = loadRazorpayCheckout();
  assert.equal(scripts.length, 2);
  browser.Razorpay = class Razorpay {};
  scripts[1].dispatchEvent(new Event("load"));

  assert.equal(await retry, browser.Razorpay);
  assert.equal(await loadRazorpayCheckout(), browser.Razorpay);
  assert.equal(scripts.length, 2);
});
