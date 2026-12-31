import { useEffect, useRef, useState } from 'react'
import { BsCheck2 } from 'react-icons/bs'
import PageLayout, { PageHeading } from '../components/PageLayout'
import { useNavigate } from 'react-router-dom'
import api, { isCanceled } from '../utils/api';
import { readSessionValue, writeSessionValue } from '../utils/sessionStorage';
import { loadRazorpayCheckout } from '../utils/razorpayCheckout';
import { useDispatch, useSelector } from 'react-redux';
import { setUserData } from '../redux/userSlice';
function Pricing() {
  const navigate = useNavigate()
  const [selectedPlan, setSelectedPlan] = useState("free");
  const [loadingPlan, setLoadingPlan] = useState(null);
  const dispatch = useDispatch()
  const user = useSelector((state) => state.user.userData)
  const [catalog, setCatalog] = useState([])
  const [message, setMessage] = useState("")
  const [pending, setPending] = useState(null)
  const checkoutOpen = useRef(false)
  const requestKey = user ? "aceit-checkout:" + user._id : null

  const planDetails = [
    {
      id: "free",
      name: "Free",
      price: "₹0",
      credits: 100,
      description: "Perfect for beginners starting interview preparation.",
      features: [
        "100 AI Interview Credits",
        "Basic Performance Report",
        "Voice Interview Access",
        "Limited History Tracking",
      ],
      default: true,
    },
    {
      id: "basic",
      name: "Starter Pack",
      price: "₹100",
      credits: 150,
      description: "Great for focused practice and skill improvement.",
      features: [
        "150 AI Interview Credits",
        "Detailed Feedback",
        "Performance Analytics",
        "Full Interview History",
      ],
    },
    {
      id: "pro",
      name: "Pro Pack",
      price: "₹500",
      credits: 650,
      description: "Best value for serious job preparation.",
      features: [
        "650 AI Interview Credits",
        "Advanced AI Feedback",
        "Skill Trend Analysis",
        "Priority AI Processing",
      ],
      badge: "Best Value",
    },
  ];



  useEffect(() => {
    const controller = new AbortController()
    api.get("/api/payment/plans", { signal: controller.signal })
      .then(({ data }) => setCatalog(data))
      .catch((error) => {
        if (!isCanceled(error)) setMessage("Pricing is temporarily unavailable.")
      })
    return () => controller.abort()
  }, [])

  useEffect(() => {
    if (!requestKey) return
    const controller = new AbortController()
    api.get("/api/payment/pending", { signal: controller.signal })
      .then(({ data }) => {
        setPending(data.order)
        if (data.order) setSelectedPlan(data.order.planId)
      })
      .catch((error) => {
        if (!isCanceled(error)) setMessage("Could not check your pending checkout.")
      })
    return () => controller.abort()
  }, [requestKey])

  const plans = planDetails.map((plan) => {
    const current = catalog.find(({ id }) => id === plan.id)
    return current ? { ...plan, price: "₹" + current.amount / 100, credits: current.credits } : plan
  })

  const handlePayment = async (plan) => {
    if (!requestKey) {
      navigate("/auth")
      return
    }
    if (checkoutOpen.current || !catalog.some(({ id }) => id === plan.id)) return
    checkoutOpen.current = true
    setLoadingPlan(plan.id)
    setMessage("")
    const unlock = () => {
      checkoutOpen.current = false
      setLoadingPlan(null)
    }
    const complete = (updatedUser) => {
      writeSessionValue(requestKey, null)
      dispatch(setUserData(updatedUser))
      navigate("/")
    }
    try {
      // Look up the durable order before creating a new checkout, including after refresh.
      const { data: recovery } = await api.get("/api/payment/pending")
      const saved = recovery.order || readSessionValue(requestKey)
      const request = saved || { planId: plan.id, requestId: crypto.randomUUID() }
      setSelectedPlan(request.planId)
      writeSessionValue(requestKey, { planId: request.planId, requestId: request.requestId })
      const { data: order } = await api.post("/api/payment/order", { planId: request.planId }, {
        headers: { "Idempotency-Key": request.requestId },
      })
      if (order.status === "paid") {
        complete(order.user)
        unlock()
        return
      }
      setPending(order)
      const Razorpay = await loadRazorpayCheckout()
      let verifying = false
      const checkout = new Razorpay({
        key: import.meta.env.VITE_RAZORPAY_KEY_ID,
        amount: order.amount,
        currency: order.currency,
        order_id: order.id,
        name: "AceIt",
        description: plans.find(({ id }) => id === order.planId)?.name,
        theme: { color: "#285640" },
        modal: { ondismiss: () => { if (!verifying) unlock() } },
        handler: async (response) => {
          verifying = true
          try {
            const { data } = await api.post("/api/payment/verify", response)
            complete(data.user)
          } catch (error) {
            setMessage(error.response?.data?.message || "Could not verify payment. Resume checkout to check its status.")
          } finally {
            unlock()
          }
        },
      })
      checkout.on("payment.failed", () => setMessage("Payment failed. You can retry the same checkout."))
      checkout.open()
    } catch (error) {
      setMessage(error.response?.data?.message || error.message || "Checkout could not be opened.")
      unlock()
    }
  }



  return (
    <PageLayout>
      <PageHeading title="Interview credits" description="Choose a credit pack for your interview practice." />
      {message && <p role="alert" className="notice notice-error mb-5">{message}</p>}
      {pending && <p className="notice mb-5" role="status">You have a pending checkout. Resume it below to continue.</p>}
      <div className="pricing-grid">
        {plans.map((plan) => {
          const isSelected = selectedPlan === plan.id;
          const disabled = Boolean(loadingPlan) || !catalog.some(({ id }) => id === plan.id) || Boolean(pending && pending.planId !== plan.id);

          return (
            <section key={plan.id} className={`surface plan-card ${isSelected ? "plan-selected" : ""}`} aria-labelledby={`plan-${plan.id}`}>
              <div className="plan-heading">
                <h2 id={`plan-${plan.id}`} className="section-title">{plan.name}</h2>
                {plan.badge && <span className="chip">{plan.badge}</span>}
                {plan.default && <span className="chip">Default</span>}
              </div>
              <p className="plan-price">{plan.price}</p>
              <p className="muted">{plan.credits} interview credits</p>
              <p className="plan-description">{plan.description}</p>
              <ul className="plan-features">
                {plan.features.map((feature) => (
                  <li key={feature}><BsCheck2 aria-hidden="true" />{feature}</li>
                ))}
              </ul>
              {!plan.default && (
                <button type="button" disabled={disabled}
                  onClick={() => isSelected ? handlePayment(plan) : setSelectedPlan(plan.id)}
                  className={`button ${isSelected ? "button-primary" : "button-secondary"} w-full`}
                  aria-label={isSelected ? undefined : `Select ${plan.name}`}>
                  {loadingPlan === plan.id ? "Processing…" : isSelected
                    ? (pending?.planId === plan.id ? "Resume checkout" : "Proceed to pay")
                    : "Select plan"}
                </button>
              )}
            </section>
          );
        })}
      </div>
    </PageLayout>
  );
}

export default Pricing;
