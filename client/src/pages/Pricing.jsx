import { useEffect, useRef, useState } from "react";
import { BsCheck2 } from "react-icons/bs";
import { useNavigate } from "react-router-dom";
import { useDispatch, useSelector } from "react-redux";
import PageLayout, { PageHeading } from "../components/PageLayout";
import api, { isCanceled } from "../utils/api";
import { readSessionValue, writeSessionValue } from "../utils/sessionStorage";
import { loadRazorpayCheckout } from "../utils/razorpayCheckout";
import { setUserData } from "../redux/userSlice";

const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2, minimumFractionDigits: 0 });
const free = { id: "free", amount: 0, credits: 100 };
const names = { free: "Free", offer: "Limited offer", basic: "Starter Pack", pro: "Pro Pack" };
const features = {
  free: ["Basic performance report", "Voice interview access", "Limited history tracking"],
  offer: ["One 50-credit practice session", "Performance report", "Voice interview access"],
  basic: ["Detailed feedback", "Performance analytics", "Full interview history"],
  pro: ["Advanced AI feedback", "Skill trend analysis", "Priority AI processing"],
};
const waiting = (stage) => ["awaiting_capture", "reconciling"].includes(stage);
const recoveryNotice = (order) => order.refundState === "full" ? "Razorpay confirmed a full refund. Your balance is up to date."
  : order.refundState === "partial" ? "Razorpay confirmed a partial refund. Your balance reflects the refund."
    : "Checkout reconciled. Your credit balance is up to date.";

export default function Pricing() {
  const navigate = useNavigate();
  const dispatch = useDispatch();
  const user = useSelector((state) => state.user.userData);
  const requestKey = user ? "aceit-checkout:" + user._id : null;
  const [selected, setSelected] = useState("free");
  const [catalog, setCatalog] = useState([]);
  const [checkoutState, setCheckoutState] = useState(null);
  const [loadingPlan, setLoadingPlan] = useState(null);
  const [message, setMessage] = useState("");
  const [notice, setNotice] = useState("");
  const [refresh, setRefresh] = useState(0);
  const checkoutOpen = useRef(false);
  const state = checkoutState?.requestKey === requestKey ? checkoutState : null;
  const pending = state?.order;
  const remaining = state?.offerRemaining;
  const selectedPlan = pending?.planId || selected;
  const packs = [free, ...["offer", "basic", "pro"].map((id) => catalog.find((plan) => plan.id === id)).filter(Boolean)];

  useEffect(() => {
    const controller = new AbortController();
    api.get("/api/payment/plans", { signal: controller.signal })
      .then(({ data }) => setCatalog(data))
      .catch((error) => {
        if (!isCanceled(error)) setMessage("Credit packs are temporarily unavailable. Reload the page to try again.");
      });
    return () => controller.abort();
  }, []);

  useEffect(() => () => { checkoutOpen.current = false; }, [requestKey]);

  useEffect(() => {
    if (!requestKey) return;
    const controller = new AbortController();
    const options = { signal: controller.signal };
    let timer;
    async function recover(requestId, retries) {
      const { data } = await api.post("/api/payment/recover", { requestId }, options);
      if (controller.signal.aborted || checkoutOpen.current) return;
      if (data.stage === "paid") {
        writeSessionValue(requestKey, null);
        dispatch(setUserData(data.user));
        setCheckoutState({ requestKey, order: null, offerRemaining: data.offerRemaining });
        setMessage("");
        setNotice(recoveryNotice(data));
      } else {
        setCheckoutState({ requestKey, order: data, offerRemaining: data.offerRemaining });
        if (waiting(data.stage) && retries > 0) {
          timer = setTimeout(() => {
            if (!checkoutOpen.current) recover(requestId, retries - 1).catch(reportError);
          }, 8_000);
        }
      }
    }
    function reportError(error) {
      if (!isCanceled(error) && !checkoutOpen.current) {
        setMessage(error.response?.data?.message || "Could not check checkout status. Reload the page to try again.");
      }
    }
    api.get("/api/payment/pending", options)
      .then(({ data }) => {
        if (controller.signal.aborted || checkoutOpen.current) return;
        setCheckoutState({ requestKey, order: data.order, offerRemaining: data.offerRemaining });
        const savedId = readSessionValue(requestKey)?.requestId;
        if (data.order || savedId) {
          return recover(data.order?.requestId || savedId, 5).catch((error) => {
            if (!data.order && error.response?.status === 404) {
              if (!controller.signal.aborted && readSessionValue(requestKey)?.requestId === savedId) {
                writeSessionValue(requestKey, null);
              }
              return;
            }
            reportError(error);
          });
        }
      })
      .catch(reportError);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [dispatch, requestKey, refresh]);

  const handlePayment = async (plan) => {
    if (!requestKey) {
      navigate("/auth", { state: { returnTo: "/pricing" } });
      return;
    }
    if (checkoutOpen.current) return;
    checkoutOpen.current = true;
    setLoadingPlan(plan.id);
    setMessage("");
    setNotice("");

    function unlock() {
      checkoutOpen.current = false;
      setLoadingPlan(null);
    }
    function apply(order) {
      setCheckoutState({ requestKey, order: order.stage === "paid" ? null : order, offerRemaining: order.offerRemaining });
      if (order.stage === "paid") {
        writeSessionValue(requestKey, null);
        dispatch(setUserData(order.user));
        if (order.refundState === "full" || order.refundState === "partial") setNotice(recoveryNotice(order));
        else navigate("/");
      } else if (waiting(order.stage)) {
        setRefresh((value) => value + 1);
      }
    }
    try {
      const { data: current } = await api.get("/api/payment/pending");
      if (current.order && (current.order.planId !== plan.id || current.order.requestId !== pending?.requestId)) {
        setCheckoutState({ requestKey, order: current.order, offerRemaining: current.offerRemaining });
        setNotice("Another checkout is pending. Review its price and resume it to continue.");
        unlock();
        return;
      }
      const saved = readSessionValue(requestKey);
      const request = current.order || (saved?.planId === plan.id && saved) ||
        { planId: plan.id, requestId: crypto.randomUUID() };
      writeSessionValue(requestKey, { planId: request.planId, requestId: request.requestId });
      setSelected(request.planId);
      const { data: order } = await api.post("/api/payment/order", { planId: request.planId }, {
        headers: { "Idempotency-Key": request.requestId },
      });
      if (!checkoutOpen.current) return;
      apply(order);
      if (order.stage !== "ready") {
        unlock();
        return;
      }
      if (!/^rzp_(test|live)_[A-Za-z0-9]+$/.test(order.keyId ?? "")) {
        throw new Error("Checkout configuration is unavailable. Please contact support.");
      }
      const Razorpay = await loadRazorpayCheckout();
      if (!checkoutOpen.current) return;
      let verifying = false;
      const checkout = new Razorpay({
        key: order.keyId,
        amount: order.amount,
        currency: order.currency,
        order_id: order.id,
        name: "AceIt",
        description: names[order.planId],
        theme: { color: "#285640" },
        modal: { ondismiss: () => {
          if (!verifying) {
            unlock();
            setRefresh((value) => value + 1);
          }
        } },
        handler: async ({ razorpay_order_id, razorpay_payment_id, razorpay_signature }) => {
          verifying = true;
          try {
            const { data } = await api.post("/api/payment/verify", { razorpay_order_id, razorpay_payment_id, razorpay_signature });
            if (checkoutOpen.current) apply(data);
          } catch (error) {
            if (!isCanceled(error)) setMessage(error.response?.data?.message || "Could not verify payment. Check its status before trying again.");
            setRefresh((value) => value + 1);
          } finally {
            unlock();
          }
        },
      });
      checkout.on("payment.failed", () => setMessage("Razorpay reported an unsuccessful attempt. You can retry this checkout."));
      checkout.open();
    } catch (error) {
      if (!isCanceled(error)) setMessage(error.response?.data?.message || error.message || "Checkout could not be opened.");
      unlock();
      setRefresh((value) => value + 1);
    }
  };

  return (
    <PageLayout>
      <PageHeading title="Interview credits" description="Choose a credit pack for your interview practice." />
      {message && <p role="alert" className="notice notice-error mb-5">{message}</p>}
      {notice && <p role="status" className="notice mb-5">{notice}</p>}
      {pending && (
        <div className="notice mb-5" role="status">
          <p>Pending checkout · {inr.format(pending.amount / 100)} for {pending.credits} credits</p>
          <p>{pending.stage === "awaiting_capture"
            ? "Waiting for Razorpay to confirm capture. Do not pay again."
            : pending.stage === "reconciling"
              ? "Razorpay is reconciling this payment. Do not pay again."
              : "Resume the same checkout to continue at its original price."}</p>
        </div>
      )}
      <div className="pricing-grid">
        {packs.map((plan) => {
          const isSelected = selectedPlan === plan.id;
          const isPending = pending?.planId === plan.id;
          const isOffer = Boolean(plan.lifetimeLimit);
          const soldOut = isOffer && remaining === 0 && !isPending;
          const disabled = Boolean(loadingPlan) || Boolean(pending && !isPending) ||
            Boolean(requestKey && !state) || soldOut;

          return (
            <section key={plan.id} className={`surface plan-card ${isSelected ? "plan-selected" : ""}`} aria-labelledby={`plan-${plan.id}`}>
              <div className="plan-heading">
                <h2 id={`plan-${plan.id}`} className="section-title">{names[plan.id]}</h2>
                {plan.id === "free" && <span className="chip">Default</span>}
                {plan.id === "pro" && <span className="chip">Best value</span>}
              </div>
              <p className="plan-price">{inr.format(plan.amount / 100)}</p>
              <p className="muted">{plan.credits} interview credits</p>
              {isOffer && <p className="plan-description" aria-live="polite">
                {remaining == null ? (requestKey ? "Checking your eligibility…" : `Up to ${plan.lifetimeLimit} lifetime purchases. Sign in to check eligibility.`)
                  : `${remaining} of ${plan.lifetimeLimit} lifetime purchases remaining`}
              </p>}
              <ul className="plan-features mt-4">
                {features[plan.id]?.map((feature) => <li key={feature}><BsCheck2 aria-hidden="true" />{feature}</li>)}
              </ul>
              {plan.id !== "free" && (
                <button type="button" disabled={disabled}
                  onClick={() => isSelected ? (waiting(pending?.stage) ? setRefresh((value) => value + 1) : handlePayment(plan)) : setSelected(plan.id)}
                  className={`button ${isSelected ? "button-primary" : "button-secondary"} w-full`}>
                  {loadingPlan === plan.id ? "Processing…" : soldOut ? "Offer limit reached" : isPending
                    ? (waiting(pending.stage) ? "Check payment status" : "Resume checkout")
                    : isSelected ? "Proceed to pay" : "Select plan"}
                </button>
              )}
            </section>
          );
        })}
      </div>
    </PageLayout>
  );
}
