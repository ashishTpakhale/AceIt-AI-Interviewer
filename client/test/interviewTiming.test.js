import assert from "node:assert/strict";
import { test } from "node:test";
import { answerTimeLeft, isAnswerWindowOpen, shouldSubmitAtDeadline } from "../src/utils/interviewTiming.js";

test("the displayed time follows the server deadline and excludes reading time", () => {
  const deadline = new Date(95_000).toISOString();
  const question = { deadline, timeLimit: 60 };
  assert.equal(answerTimeLeft(question, 20_000, 5_000), 60);
  assert.equal(answerTimeLeft(question, 20_000, 20_000), 55);
  assert.equal(answerTimeLeft(question, 20_000, 74_999), 1);
  assert.equal(answerTimeLeft(question, 20_000, 76_000), 0);
});

test("deadline does not trigger submission again after a click or during feedback recovery", () => {
  const state = { timeLeft: 0, question: {}, feedback: "", busy: false, alreadySubmitted: false };
  assert.equal(shouldSubmitAtDeadline(state), true);
  assert.equal(shouldSubmitAtDeadline({ ...state, busy: true }), false);
  assert.equal(shouldSubmitAtDeadline({ ...state, alreadySubmitted: true }), false);
  assert.equal(shouldSubmitAtDeadline({ ...state, question: { awaitingFeedback: true } }), false);
  assert.equal(shouldSubmitAtDeadline({ ...state, feedback: "Done" }), false);
});

test("voice input follows the server answer window and closes at the deadline", () => {
  const question = { answerOpensAt: new Date(35_000), deadline: new Date(95_000) };
  assert.equal(isAnswerWindowOpen(question, 20_000, 14_999), false);
  assert.equal(isAnswerWindowOpen(question, 20_000, 15_000), true);
  assert.equal(isAnswerWindowOpen(question, 20_000, 74_999), true);
  assert.equal(isAnswerWindowOpen(question, 20_000, 75_000), false);
  assert.equal(isAnswerWindowOpen({ ...question, awaitingFeedback: true }, 20_000, 15_000), false);
});
