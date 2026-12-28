import { HttpError } from "../middlewares/errors.js";

function parseJson(content) {
  const cleaned = content.replace(/^\s*```(?:json)?\s*([\s\S]*?)\s*```\s*$/i, "$1");
  try {
    return JSON.parse(cleaned);
  } catch {
    throw new HttpError(502, "The AI service returned an invalid response. Please retry.");
  }
}

function boundedText(value, max, allowEmpty = false) {
  return typeof value === "string" && value.length <= max && (allowEmpty || Boolean(value.trim()));
}

export function resumeDetails(content) {
  const value = parseJson(content);
  const list = (items) => Array.isArray(items) && items.length <= 15 && items.every((item) => boundedText(item, 120));
  if (!value || !boundedText(value.role, 160, true) || !boundedText(value.experience, 80, true) ||
      !list(value.projects) || !list(value.skills)) {
    throw new HttpError(502, "The AI service returned invalid resume details. Please retry.");
  }
  return { role: value.role, experience: value.experience, projects: value.projects, skills: value.skills };
}

export function answerScores(content) {
  const value = parseJson(content);
  const score = (number) => Number.isFinite(number) && number >= 0 && number <= 10;
  if (!value || !score(value.confidence) || !score(value.communication) || !score(value.correctness) ||
      !boundedText(value.feedback, 240)) {
    throw new HttpError(502, "The AI service returned invalid feedback. Please retry.");
  }
  const { confidence, communication, correctness, feedback } = value;
  return { confidence, communication, correctness, feedback, score: Math.round((confidence + communication + correctness) / 3) };
}

export function redactResume(text) {
  return text
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[email]")
    .replace(/https?:\/\/[^\s]+/gi, "[link]")
    .replace(/(?:\+\d{1,3}[ .-]?)?\(?\d{3}\)?[ .-]?\d{3}[ .-]?\d{4}\b/g, "[phone]");
}
