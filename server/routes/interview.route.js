import express from "express"
import isAuth from "../middlewares/isAuth.js"
import { uploadResume } from "../middlewares/multer.js"
import { authenticatedLimit, concurrentRequests, limitedWork } from "../middlewares/limits.js"
import { analyzeResume, finishInterview, generateQuestion, getInterviewReport, getMyInterviews, submitAnswer,
    getActiveInterview, getInterviewSession, startQuestion } from "../controllers/interview.controller.js"




const interviewRouter = express.Router()

const aiWorkLimit = concurrentRequests(12, 2);
interviewRouter.post("/resume", isAuth, authenticatedLimit(4), ...limitedWork(analyzeResume, aiWorkLimit, uploadResume))
interviewRouter.post("/generate-questions", isAuth, authenticatedLimit(6), ...limitedWork(generateQuestion, aiWorkLimit))
interviewRouter.post("/submit-answer", isAuth, authenticatedLimit(20), ...limitedWork(submitAnswer, aiWorkLimit))
interviewRouter.post("/finish",isAuth,finishInterview)
interviewRouter.post("/question/start", isAuth, authenticatedLimit(30), startQuestion)
interviewRouter.get("/active", isAuth, getActiveInterview)
interviewRouter.get("/session/:id", isAuth, getInterviewSession)

interviewRouter.get("/get-interview",isAuth,getMyInterviews)
interviewRouter.get("/report/:id",isAuth,getInterviewReport)



export default interviewRouter
