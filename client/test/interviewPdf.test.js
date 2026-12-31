import assert from "node:assert/strict";
import test from "node:test";
import { createInterviewPdf } from "../src/utils/interviewPdf.js";

test("the report PDF includes scores, advice, questions, and feedback", () => {
  const pdf = createInterviewPdf({
    finalScore: 8.5,
    confidence: 8,
    communication: 9,
    correctness: 8.5,
    questionWiseScore: [{ question: "Describe a design decision.", score: 8.5, feedback: "Give a measurable outcome." }],
  }).output();

  assert.match(pdf, /^%PDF-/);
  assert.match(pdf, /Final Score: 8\.5\/10/);
  assert.match(pdf, /Communication: 9/);
  assert.match(pdf, /Professional Advice/);
  assert.match(pdf, /Describe a design decision\./);
  assert.match(pdf, /Give a measurable outcome\./);
});
