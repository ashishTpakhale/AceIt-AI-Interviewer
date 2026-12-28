import React, { useEffect, useRef, useState } from 'react'
import { FaArrowLeft, FaCheckCircle } from 'react-icons/fa'
import { useNavigate } from 'react-router-dom'
import { motion } from "motion/react";
import axios from 'axios';
import { ServerUrl } from '../App';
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
    axios.get(ServerUrl + "/api/payment/plans", { signal: controller.signal })
      .then(({ data }) => setCatalog(data))
      .catch((error) => {
        if (!axios.isCancel(error)) setMessage("Pricing is temporarily unavailable.")
      })
    return () => controller.abort()
  }, [])

  useEffect(() => {
    if (!requestKey) return
    const controller = new AbortController()
    axios.get(ServerUrl + "/api/payment/pending", { withCredentials: true, signal: controller.signal })
      .then(({ data }) => {
        setPending(data.order)
        if (data.order) setSelectedPlan(data.order.planId)
      })
      .catch((error) => {
        if (!axios.isCancel(error)) setMessage("Could not check your pending checkout.")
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
      sessionStorage.removeItem(requestKey)
      dispatch(setUserData(updatedUser))
      navigate("/")
    }
    try {
      // Look up the durable order before creating a new checkout, including after refresh.
      const { data: recovery } = await axios.get(ServerUrl + "/api/payment/pending", { withCredentials: true })
      const saved = recovery.order || JSON.parse(sessionStorage.getItem(requestKey) || "null")
      const request = saved || { planId: plan.id, requestId: crypto.randomUUID() }
      setSelectedPlan(request.planId)
      sessionStorage.setItem(requestKey, JSON.stringify({ planId: request.planId, requestId: request.requestId }))
      const { data: order } = await axios.post(ServerUrl + "/api/payment/order", { planId: request.planId }, {
        withCredentials: true,
        headers: { "Idempotency-Key": request.requestId },
      })
      if (order.status === "paid") {
        complete(order.user)
        unlock()
        return
      }
      setPending(order)
      if (!window.Razorpay) throw new Error("Checkout failed to load. Please retry.")
      let verifying = false
      const checkout = new window.Razorpay({
        key: import.meta.env.VITE_RAZORPAY_KEY_ID,
        amount: order.amount,
        currency: order.currency,
        order_id: order.id,
        name: "AceIt",
        description: plans.find(({ id }) => id === order.planId)?.name,
        theme: { color: "#10b981" },
        modal: { ondismiss: () => { if (!verifying) unlock() } },
        handler: async (response) => {
          verifying = true
          try {
            const { data } = await axios.post(ServerUrl + "/api/payment/verify", response, { withCredentials: true })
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
    <div className='min-h-screen bg-gradient-to-br from-gray-50 to-emerald-50 py-16 px-6'>

      <div className='max-w-6xl mx-auto mb-14 flex items-start gap-4'>

        <button onClick={() => navigate("/")} className='mt-2 p-3 rounded-full bg-white shadow hover:shadow-md transition'>
          <FaArrowLeft className='text-gray-600' />
        </button>

        <div className="text-center w-full">
          <h1 className="text-4xl font-bold text-gray-800">
            Choose Your Plan
          </h1>
          <p className="text-gray-500 mt-3 text-lg">
            Flexible pricing to match your interview preparation goals.
          </p>
        </div>
      </div>


      {message && <p role="alert" className="mx-auto mb-6 max-w-3xl text-center text-red-700">{message}</p>}
      <div className='grid md:grid-cols-2 lg:grid-cols-3 gap-8 max-w-6xl mx-auto'>

        {plans.map((plan) => {
          const isSelected = selectedPlan === plan.id

          return (
            <motion.div key={plan.id}
              whileHover={!plan.default && { scale: 1.03 }}
              onClick={() => !plan.default && setSelectedPlan(plan.id)}

              className={`relative rounded-3xl p-8 transition-all duration-300 border 
                ${isSelected
                  ? "border-emerald-600 shadow-2xl bg-white"
                  : "border-gray-200 bg-white shadow-md"
                }
                ${plan.default ? "cursor-default" : "cursor-pointer"}
              `}
            >

              {/* Badge */}
              {plan.badge && (
                <div className="absolute top-6 right-6 bg-emerald-600 text-white text-xs px-4 py-1 rounded-full shadow">
                  {plan.badge}
                </div>
              )}

              {/* Default Tag */}
              {plan.default && (
                <div className="absolute top-6 right-6 bg-gray-200 text-gray-700 text-xs px-3 py-1 rounded-full">
                  Default
                </div>
              )}

              {/* Plan Name */}
              <h3 className="text-xl font-semibold text-gray-800">
                {plan.name}
              </h3>

              {/* Price */}
              <div className="mt-4">
                <span className="text-3xl font-bold text-emerald-600">
                  {plan.price}
                </span>
                <p className="text-gray-500 mt-1">
                  {plan.credits} Credits
                </p>
              </div>

              {/* Description */}
              <p className="text-gray-500 mt-4 text-sm leading-relaxed">
                {plan.description}
              </p>

              {/* Features */}
              <div className="mt-6 space-y-3 text-left">
                {plan.features.map((feature, i) => (
                  <div key={i} className="flex items-center gap-3">
                    <FaCheckCircle className="text-emerald-500 text-sm" />
                    <span className="text-gray-700 text-sm">
                      {feature}
                    </span>
                  </div>
                ))}
              </div>

              {!plan.default &&
                <button
                disabled={Boolean(loadingPlan) || !catalog.some(({ id }) => id === plan.id) || (pending && pending.planId !== plan.id)}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (!isSelected) {
                      setSelectedPlan(plan.id)
                    } else {
                      handlePayment(plan)
                    }
                  }} className={`w-full mt-8 py-3 rounded-xl font-semibold transition ${isSelected
                    ? "bg-emerald-600 text-white hover:opacity-90"
                    : "bg-gray-100 text-gray-700 hover:bg-emerald-50"
                    }`}>
                  {loadingPlan === plan.id
                    ? "Processing..."
                    : isSelected
                      ? (pending?.planId === plan.id ? "Resume Checkout" : "Proceed to Pay")
                      : "Select Plan"}

                </button>
              }
            </motion.div>
          )
        })}
      </div>

    </div>
  )
}

export default Pricing
