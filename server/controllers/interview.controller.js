import { extractResume } from "../services/resume.js";
import { analyzeResumeText, generateInterviewQuestions, interviewProfile } from "../services/interviewAi.js";
import User from "../models/user.model.js";
import { beginQuestion, completeInterview, interviewProgress, recordAnswer, reportDetails } from "../services/interviewProgress.js";
import { interviewHistory } from "../services/interviewHistory.js";
import { startInterview } from "../services/interviewCredits.js";
import { validRequestId } from "../services/payments.js";
import Interview from "../models/interview.model.js";
import { findOwnedInterview } from "../services/interviews.js";
import { HttpError } from "../middlewares/errors.js";

export const analyzeResume = async (req, res) => {
  const client = new AbortController();
  const disconnect = () => client.abort();
  res.once("close", disconnect);
  try {
    const text = await extractResume(req.file, client.signal);
    const result = await analyzeResumeText(text, client.signal);
    if (!client.signal.aborted) res.json(result);
  } finally {
    res.off("close", disconnect);
    delete req.file;
  }
};


export const generateQuestion = async (req, res) => {
  const { role, experience, mode, projects, skills } = req.body || {};
  const requestId = req.get("Idempotency-Key");
  const validText = (value, max) => typeof value === "string" && value.trim() && value.length <= max;
  const profile = interviewProfile({ projects: projects ?? [], skills: skills ?? [] }, true);
  if (!validRequestId(requestId) || !validText(role, 160) || !validText(experience, 80) ||
      !["HR", "Technical"].includes(mode) || !profile) {
    throw new HttpError(400, "Invalid interview setup.");
  }
  res.json(await startInterview({
    userId: req.userId, requestId, role: role.trim(), experience: experience.trim(), mode, ...profile,
    generate: generateInterviewQuestions,
  }));
};


export const startQuestion = async (req, res) => {
  const { interviewId, questionIndex } = req.body || {};
  res.json(await beginQuestion(interviewId, req.userId, questionIndex));
};

export const submitAnswer = async (req, res) => {
  const { interviewId, questionIndex, answer } = req.body || {};
  res.json(await recordAnswer({ interviewId, questionIndex, answer, userId: req.userId }));
};

export const finishInterview = async (req, res) => {
  res.json(await completeInterview(req.body?.interviewId, req.userId));
};

export const getActiveInterview = async (req, res) => {
  const interview = await Interview.findOne({
    userId: req.userId, status: "Incompleted", generationState: { $ne: "pending" },
  }).sort({ createdAt: -1 });
  const account = interview ? await User.findById(req.userId).select("name") : null;
  res.json({ interview: interview ? interviewProgress(interview, account) : null });
};

export const getInterviewSession = async (req, res) => {
  const interview = await findOwnedInterview(req.params.id, req.userId);
  const account = await User.findById(req.userId).select("name");
  res.json(interviewProgress(interview, account));
};

export const getMyInterviews = async (req, res) => {
  const { interviews, nextCursor } = await interviewHistory(req.userId, req.query.cursor);
  if (nextCursor) res.set("X-Next-Cursor", nextCursor);
  res.json(interviews);
};

export const getInterviewReport = async (req, res) => {
  const interview = await findOwnedInterview(req.params.id, req.userId);
  if (interview.status !== "completed") throw new HttpError(409, "Finish the interview to view its report.");
  res.json(reportDetails(interview));
};
