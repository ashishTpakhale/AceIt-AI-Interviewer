import assert from "node:assert/strict";
import { test } from "node:test";
import { answerLengthLimit, appendAnswerTranscript, createInterviewRecognition,
  getSpeechRecognition } from "../src/utils/interviewRecognition.js";

const result = (transcript, isFinal = false) => Object.assign([{ transcript }], { isFinal });

test("detects standard and prefixed recognition and leaves unsupported or insecure contexts text-only", () => {
  class Standard {}
  class Prefixed {}
  assert.equal(getSpeechRecognition({ SpeechRecognition: Standard, webkitSpeechRecognition: Prefixed }), Standard);
  assert.equal(getSpeechRecognition({ webkitSpeechRecognition: Prefixed }), Prefixed);
  assert.equal(getSpeechRecognition({ SpeechRecognition: Standard, isSecureContext: false }), null);
  assert.equal(getSpeechRecognition({}), null);
});

function setup() {
  const instances = [];
  class FakeRecognition {
    starts = 0;
    stops = 0;
    aborts = 0;
    constructor() { instances.push(this); }
    start() { this.starts++; }
    stop() { this.stops++; }
    abort() { this.aborts++; }
    results(...results) { this.onresult?.({ results }); }
  }
  const draft = { text: "", preview: "", state: "idle", message: "" };
  const mic = createInterviewRecognition(FakeRecognition, {
    onTranscript: (text) => { draft.text = appendAnswerTranscript(draft.text, text); },
    onPreview: (text) => { draft.preview = text; },
    onState: (state) => { draft.state = state; },
    onMessage: (message) => { draft.message = message; },
  });
  function start(canContinue = () => true) {
    mic.start(canContinue);
    const recognition = instances.at(-1);
    recognition?.onstart?.();
    return recognition;
  }
  return { instances, draft, mic, start };
}

test("replaces provisional words and adds each final result once to the editable draft", () => {
  const { mic, draft, start, instances } = setup();
  draft.text = "Typed introduction";
  const recognition = start();
  assert.equal(draft.state, "listening");
  assert.equal(recognition.continuous && recognition.interimResults, true);
  mic.start(() => true);
  assert.equal(instances.length, 1);
  const first = result("spoken sentence.", true);
  recognition.results(result("spoken"));
  assert.equal(draft.preview, "spoken");
  assert.equal(draft.text, "Typed introduction");
  recognition.results(first, result("Next"));
  recognition.results(first, result("Next idea"));
  assert.equal(draft.preview, "Next idea");
  assert.equal(draft.text, "Typed introduction spoken sentence.");
  draft.text = "Edited introduction spoken sentence.";
  mic.stop();
  mic.stop();
  assert.equal(recognition.stops, 1);
  assert.equal(draft.state, "stopping");
  recognition.results(first, result("Next idea.", true));
  recognition.onend();
  assert.equal(draft.text, "Edited introduction spoken sentence. Next idea.");
  assert.equal(draft.preview, "");
  assert.equal(draft.state, "idle");
});

test("finalizes the available draft for submission and ignores late callbacks after the question ends", () => {
  const { start, mic, draft } = setup();
  const recognition = start();
  recognition.results(result("I built a parser.", true), result("It handled"));
  const lateResult = recognition.onresult;
  const lateEnd = recognition.onend;
  mic.finish();
  mic.finish();
  const submitted = draft.text;
  assert.equal(submitted, "I built a parser. It handled");
  assert.equal(recognition.aborts, 1);
  draft.text = "";
  const next = start();
  lateResult({ results: [result("Must not enter the new question.", true)] });
  lateEnd();
  next.results(result("New answer.", true));
  assert.equal(draft.text, "New answer.");
  mic.discard();
});

test("a late microphone grant or speech event cannot capture after the answer window closes", () => {
  const { mic, draft, instances, start } = setup();
  let open = false;
  mic.start(() => open);
  assert.equal(instances.length, 0);
  open = true;
  mic.start(() => open);
  assert.equal(draft.state, "starting");
  open = false;
  instances[0].onstart();
  assert.equal(instances[0].aborts, 1);
  assert.equal(draft.state, "idle");
  open = true;
  const recognition = start(() => open);
  recognition.results(result("Available before the cutoff"));
  open = false;
  recognition.results(result("Too late", true));
  assert.equal(draft.text, "Available before the cutoff");
  assert.equal(draft.state, "idle");
});

test("handles denied permission, silence, and interruptions without losing available text", () => {
  const { start, draft } = setup();
  start().onerror({ error: "not-allowed" });
  assert.match(draft.message, /access was denied/);
  assert.equal(draft.state, "idle");
  start().onend();
  assert.match(draft.message, /No speech was detected/);
  const recognition = start();
  recognition.results(result("I kept my draft"));
  recognition.onerror({ error: "network" });
  assert.match(draft.message, /lost its connection/);
  assert.equal(draft.text, "I kept my draft");
  assert.equal(draft.preview, "");
  start().onnomatch();
  assert.match(draft.message, /could not be transcribed/);
});

test("cleans up a stalled stop and silently detaches a microphone on unmount", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { mic, draft, start } = setup();
  const recognition = start();
  recognition.results(result("Still available"));
  mic.stop();
  t.mock.timers.tick(1000);
  assert.equal(recognition.aborts, 1);
  assert.equal(draft.text, "Still available");
  assert.equal(draft.state, "idle");
  const next = start();
  next.results(result("Do not keep this"));
  mic.discard(true);
  assert.equal(next.onresult, null);
  assert.equal(next.aborts, 1);
  assert.equal(draft.text, "Still available");
});

test("appending speech respects the answer length limit without splitting characters", () => {
  const almostFull = "x".repeat(answerLengthLimit - 2);
  assert.equal(appendAnswerTranscript(almostFull, "😀more"), almostFull + " �");
  assert.equal(appendAnswerTranscript("Typed text", " "), "Typed text");
  assert.equal(appendAnswerTranscript("Typed text ", "spoke"), "Typed text spoke");
});
