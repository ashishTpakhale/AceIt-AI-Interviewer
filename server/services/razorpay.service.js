import { HttpError } from "../middlewares/errors.js";

async function request(path, body) {
  const credentials = Buffer.from(`${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`);
  let response;
  try {
    response = await fetch(`https://api.razorpay.com/v1/${path}`, {
      method: body ? "POST" : "GET",
      headers: { Authorization: `Basic ${credentials.toString("base64")}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(10_000),
      redirect: "error",
    });
    if (response.ok) return await response.json();
  } catch {
    throw new HttpError(503, "The payment provider is temporarily unavailable.");
  }
  throw new HttpError(502, "The payment provider could not complete the request.");
}

async function findOrders(receipt, attemptedAt) {
  const initial = await request(`orders?${new URLSearchParams({ receipt, count: "2" })}`);
  if (!attemptedAt || !Array.isArray(initial.items) || initial.items.length > 0) return initial;

  // Sandbox receipt searches can miss orders that are visible in the time-window listing.
  const seconds = Math.floor(attemptedAt.getTime() / 1000);
  const window = new URLSearchParams({
    from: String(seconds - 120),
    to: String(seconds + 120),
    count: "100",
  });
  const recent = await request(`orders?${window}`);
  if (!Array.isArray(recent.items) || recent.items.length >= 100) {
    throw new HttpError(502, "Checkout lookup requires reconciliation.");
  }
  return { items: recent.items.filter((item) => item?.receipt === receipt) };
}

export default {
  fetchOrder: (id) => request(`orders/${encodeURIComponent(id)}`),
  fetchRefunds: (id) => request(`payments/${encodeURIComponent(id)}/refunds?count=100`),
  createOrder: (details) => request("orders", details),
  findOrders,
  fetchOrderPayments: (id) => request(`orders/${encodeURIComponent(id)}/payments`),
  fetchPayment: (id) => request(`payments/${encodeURIComponent(id)}`),
};
