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

export default {
  createOrder: (details) => request("orders", details),
  findOrders: (receipt) => request(`orders?${new URLSearchParams({ receipt, count: "2" })}`),
  fetchOrderPayments: (id) => request(`orders/${encodeURIComponent(id)}/payments`),
  fetchPayment: (id) => request(`payments/${encodeURIComponent(id)}`),
};
