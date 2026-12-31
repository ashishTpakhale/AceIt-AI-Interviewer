const checkoutUrl = "https://checkout.razorpay.com/v1/checkout.js";
let loading;

export function loadRazorpayCheckout() {
  if (typeof window.Razorpay === "function") return Promise.resolve(window.Razorpay);
  if (loading) return loading;

  loading = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = checkoutUrl;
    script.async = true;

    const fail = () => {
      clearTimeout(timeout);
      script.remove();
      reject(new Error("Checkout failed to load. Please retry."));
    };
    const timeout = setTimeout(fail, 15_000);

    script.addEventListener("load", () => {
      if (typeof window.Razorpay !== "function") {
        fail();
        return;
      }
      clearTimeout(timeout);
      resolve(window.Razorpay);
    }, { once: true });
    script.addEventListener("error", fail, { once: true });
    document.head.append(script);
  }).finally(() => {
    loading = undefined;
  });

  return loading;
}
