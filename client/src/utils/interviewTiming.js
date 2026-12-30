export function remainingSeconds(deadline, serverOffset = 0, now = Date.now()) {
  return Math.max(0, Math.ceil((Date.parse(deadline) - (now + serverOffset)) / 1000));
}

export function answerTimeLeft(question, serverOffset, now = Date.now()) {
  if (!question) return 0;
  return Math.min(question.timeLimit, remainingSeconds(question.deadline, serverOffset, now));
}

export function isAnswerWindowOpen(question, serverOffset, now = Date.now()) {
  if (!question || question.awaitingFeedback) return false;
  const serverTime = now + serverOffset;
  return serverTime >= Date.parse(question.answerOpensAt) && serverTime < Date.parse(question.deadline);
}

export function shouldSubmitAtDeadline({ timeLeft, question, feedback, busy, alreadySubmitted }) {
  return timeLeft === 0 && Boolean(question) && !question.awaitingFeedback && !feedback && !busy && !alreadySubmitted;
}
