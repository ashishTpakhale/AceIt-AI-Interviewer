import express from "express"
import dotenv from "dotenv"
import connectDb from "./config/connectDb.js"
import cookieParser from "cookie-parser"
dotenv.config()
import cors from "cors"
import authRouter from "./routes/auth.route.js"
import userRouter from "./routes/user.route.js"
import interviewRouter from "./routes/interview.route.js"
import paymentRouter from "./routes/payment.route.js"
import { paymentHandlers } from "./controllers/payment.controller.js"
import { handleError } from "./middlewares/errors.js"
import { trustedOrigin } from "./middlewares/trustedOrigin.js"

const app = express()
const clientOrigin = process.env.CLIENT_ORIGIN || "http://localhost:5173"
app.use(cors({
    origin:clientOrigin,
    credentials:true
}))

app.post("/api/payment/webhook", express.raw({ type: "application/json", limit: "128kb", inflate: false }), paymentHandlers().webhook)
app.use(express.json())
app.use(cookieParser())
app.use("/api", trustedOrigin(clientOrigin))

app.use("/api/auth" , authRouter)
app.use("/api/user", userRouter)
app.use("/api/interview" , interviewRouter)
app.use("/api/payment" , paymentRouter)
app.use(handleError)

const PORT = process.env.PORT || 6000
app.listen(PORT , ()=>{
    console.log(`Server running on port ${PORT}`)
    connectDb()
})
