import { HttpError } from "../middlewares/errors.js";
import Interview from "../models/interview.model.js";
import { adaptiveQuestion, gradeAnswer, nextQuestionContext } from "./interviewAi.js";
import { findOwnedInterview } from "./interviews.js";

const readingTimeMs = 8000;
const settled = (question) => Boolean(question.submittedAt || question.feedback);
const questionDeadline = (question) => new Date(question.startedAt.getTime() + readingTimeMs + question.timeLimit * 1000);

function nextIndex(interview) {
  const index = interview.questions.findIndex((question) => !settled(question));
  return index === -1 ? interview.questions.length : index;
}

export function interviewProgress(interview, user) {
  const index = nextIndex(interview);
  const question = interview.questions[index];
  return {
    interviewId: interview._id, userName: user?.name, questionCount: interview.questions.length,
    index, status: interview.status,
    question: question?.startedAt ? {
      question: question.question, timeLimit: question.timeLimit,
      answerOpensAt: new Date(question.startedAt.getTime() + readingTimeMs),
      deadline: questionDeadline(question), awaitingFeedback: Boolean(question.receivedAt),
    } : null,
    serverTime: Date.now(),
  };
}

export async function beginQuestion(interviewId, userId, index) {
  const interview = await findOwnedInterview(interviewId, userId);
  if (!Number.isInteger(index) || index < 0 || index >= interview.questions.length) {
    throw new HttpError(400, "Invalid question index.");
  }
  if (interview.status !== "Incompleted" || index !== nextIndex(interview)) {
    throw new HttpError(409, "Refresh to continue from the current question.");
  }
  if (interview.questions[index].startedAt) return interviewProgress(interview);
  const path = `questions.${index}`;
  const questionId = interview.questions[index]._id;
  const updated = await Interview.findOneAndUpdate(
    { _id: interview._id, userId, status: "Incompleted", questions: { $elemMatch: { _id: questionId, startedAt: null } } },
    { $set: { [`${path}.startedAt`]: new Date() } },
    { returnDocument: "after" },
  );
  return interviewProgress(updated || await findOwnedInterview(interviewId, userId));
}

export async function recordAnswer({ interviewId, userId, questionIndex, answer }, evaluate = gradeAnswer) {
  const interview = await findOwnedInterview(interviewId, userId);
  if (!Number.isInteger(questionIndex) || questionIndex < 0 || questionIndex >= interview.questions.length ||
      typeof answer !== "string" || answer.length > 5000) {
    throw new HttpError(400, "Invalid answer or question index.");
  }
  const question = interview.questions[questionIndex];
  const feedback = (item) => ({ feedback: item.feedback, progress: interviewProgress(item.ownerDocument()) });
  if (settled(question)) return feedback(question);
  if (interview.status !== "Incompleted" || questionIndex !== nextIndex(interview) || !question.startedAt) {
    throw new HttpError(409, "This question is not accepting answers.");
  }
  const now = new Date();
  const timedOut = !question.receivedAt && now.getTime() > questionDeadline(question).getTime() + 1000;
  const text = question.receivedAt ? question.answer : timedOut ? "" : answer.trim();
  const path = `questions.${questionIndex}`;
  const lease = new Date(now.getTime() + 30_000);
  const filter = { _id: interview._id, userId, status: "Incompleted" };
  const claimed = await Interview.findOneAndUpdate(
    { ...filter, questions: { $elemMatch: {
      _id: question._id, submittedAt: null, feedback: { $in: ["", null] }, receivedAt: question.receivedAt || null,
      $or: [{ gradingUntil: null }, { gradingUntil: { $lte: now } }],
    } } },
    { $set: { [`${path}.receivedAt`]: question.receivedAt || now, [`${path}.answer`]: text, [`${path}.gradingUntil`]: lease } },
    { returnDocument: "after" },
  );
  if (!claimed) {
    const current = (await findOwnedInterview(interviewId, userId)).questions[questionIndex];
    if (settled(current)) return feedback(current);
    throw new HttpError(409, "This answer is already being evaluated. Retry in a moment.");
  }
  const grading = { ...filter, questions: { $elemMatch: { _id: question._id, gradingUntil: lease, submittedAt: null } } };
  try {
    const context = text ? nextQuestionContext(claimed, questionIndex) : null;
    const result = text ? await evaluate(question.question, text, context) : {
      confidence: 0, communication: 0, correctness: 0, score: 0,
      feedback: timedOut ? "Time limit exceeded. Answer not evaluated." : "You did not submit an answer.",
    };
    const { confidence, communication, correctness, score, feedback: message } = result;
    const grade = {
      $set: {
        [`${path}.confidence`]: confidence, [`${path}.communication`]: communication,
        [`${path}.correctness`]: correctness, [`${path}.score`]: score, [`${path}.feedback`]: message,
        [`${path}.submittedAt`]: new Date(),
      },
      $unset: { [`${path}.gradingUntil`]: "" },
    };
    const options = { returnDocument: "after", runValidators: true };
    const replacement = adaptiveQuestion(result, text, context, claimed.questions);
    let saved;
    if (replacement) {
      const next = claimed.questions[questionIndex + 1];
      const untouched = {
        _id: next._id, question: next.question, objective: next.objective, startedAt: null, receivedAt: null, submittedAt: null,
        gradingUntil: null, answer: { $in: ["", null] }, feedback: { $in: ["", null] },
      };
      // Both the grade and the text change use the same write and the current grading lease.
      saved = await Interview.findOneAndUpdate(
        { ...grading, $and: [{ questions: { $elemMatch: untouched } }] },
        { ...grade, $set: { ...grade.$set, [`questions.${questionIndex + 1}.question`]: replacement } },
        options,
      );
    }
    if (!saved) saved = await Interview.findOneAndUpdate(grading, grade, options);
    if (!saved) throw new HttpError(409, "This answer changed. Refresh and retry.");
    return feedback(saved.questions[questionIndex]);
  } finally {
    await Interview.updateOne(grading, { $unset: { [`${path}.gradingUntil`]: "" } });
  }
}

export function reportDetails(interview) {
  const { questions } = interview;
  const roundedAverage = (field) => {
    const total = questions.reduce((sum, item) => sum + (item[field] || 0), 0);
    return questions.length ? Number((total / questions.length).toFixed(1)) : 0;
  };
  return {
    finalScore: interview.finalScore,
    confidence: roundedAverage("confidence"),
    communication: roundedAverage("communication"),
    correctness: roundedAverage("correctness"),
    questionWiseScore: questions.map(({ question, score, feedback, confidence, communication, correctness }) =>
      ({ question, score, feedback, confidence, communication, correctness })),
  };
}

export async function completeInterview(interviewId, userId) {
  const interview = await findOwnedInterview(interviewId, userId);
  if (interview.status === "completed") return reportDetails(interview);
  if (nextIndex(interview) < interview.questions.length) throw new HttpError(409, "Answer the remaining questions first.");
  const score = interview.questions.reduce((total, question) => total + (question.score || 0), 0);
  const finalScore = interview.questions.length ? Number((score / interview.questions.length).toFixed(1)) : 0;
  const completed = await Interview.findOneAndUpdate(
    { _id: interview._id, userId, status: "Incompleted" },
    { $set: { finalScore, status: "completed" } },
    { returnDocument: "after" },
  );
  return reportDetails(completed || await findOwnedInterview(interviewId, userId));
}
