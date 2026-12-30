import assert from "node:assert/strict";
import { test } from "node:test";
import axios from "axios";
import { answerScores, redactResume, resumeDetails } from "../services/interviewAi.js";
import { extractResume } from "../services/resume.js";
import { concurrentRequests, limitedWork } from "../middlewares/limits.js";
import { askAi } from "../services/openRouter.service.js";

function samplePdf() {
  const content = "BT /F1 12 Tf 70 720 Td (Developer email test@example.test) Tj ET";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  ];
  let document = "%PDF-1.4\n";
  const offsets = objects.map((value, index) => {
    const offset = document.length;
    document += `${index + 1} 0 obj\n${value}\nendobj\n`;
    return offset;
  });
  const xref = document.length;
  document += `xref\n0 6\n0000000000 65535 f \n${offsets.map((offset) => String(offset).padStart(10, "0") + " 00000 n \n").join("")}`;
  document += `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return { mimetype: "application/pdf", buffer: Buffer.from(document) };
}

test("resume parser validates input and omits identified contact details", async () => {
  await assert.rejects(extractResume(), { status: 400 });
  await assert.rejects(extractResume({ mimetype: "application/pdf", buffer: Buffer.from("invalid") }), { status: 415 });
  await assert.rejects(extractResume({ mimetype: "application/pdf", buffer: Buffer.from("%PDF-1.4\ninvalid") }), { status: 422 });
  assert.equal(await extractResume(samplePdf()), "Developer email [email]");
  assert.equal(redactResume("https://example.test test@example.test 555-123-4567"), "[link] [email] [phone]");
});

test("validates AI response shapes and bounds and computes scores independently", () => {
  assert.throws(() => resumeDetails("{}"), { status: 502 });
  assert.throws(() => resumeDetails('{"role":"Dev","experience":"2","projects":[{}],"skills":[]}'), { status: 502 });
  assert.deepEqual(resumeDetails('{"role":"Dev","experience":"2","projects":[],"skills":[]}'),
    { role: "Dev", experience: "2", projects: [], skills: [] });
  assert.equal(answerScores('{"confidence":6,"communication":5,"correctness":3,"finalScore":10,"feedback":"Good start."}').score, 5);
  assert.throws(() => answerScores('{"confidence":12,"communication":5,"correctness":3,"feedback":"Good."}'), { status: 502 });
});

test("limits concurrent work and releases rejected or finished requests", async () => {
  const guard = concurrentRequests(2, 1);
  const first = { userId: "first" };
  const second = { userId: "second" };
  guard(first, {}, () => {});
  assert.throws(() => guard({ userId: "first" }, {}, () => {}), { status: 429 });
  guard(second, {}, () => {});
  assert.throws(() => guard({ userId: "third" }, {}, () => {}), { status: 429 });
  const [fail] = limitedWork(async () => { throw new Error("AI failed"); });
  await assert.rejects(fail(first, {}), /AI failed/);
  guard({ userId: "first" }, {}, () => {});
});

test("uses the configured AI provider and turns an upstream timeout into a sanitized response", async (t) => {
  const adapter = axios.defaults.adapter;
  const keys = { SARVAM_API_KEY: process.env.SARVAM_API_KEY, OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY };
  t.after(() => {
    axios.defaults.adapter = adapter;
    for (const [key, value] of Object.entries(keys)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  process.env.SARVAM_API_KEY = " ";
  process.env.OPENROUTER_API_KEY = "mock-openrouter";
  const messages = [{ role: "user", content: "Test prompt" }];
  axios.defaults.adapter = async (config) => {
    assert.equal(new URL(config.url).hostname, "openrouter.ai");
    assert.equal(JSON.parse(config.data).max_tokens, 100);
    assert.equal(JSON.parse(config.data).response_format, undefined);
    assert.equal(config.timeout, 20_000);
    return { data: { choices: [{ message: { content: "Example response." } }] }, status: 200 };
  };
  assert.equal(await askAi(messages, { maxTokens: 100 }), "Example response.");
  axios.defaults.adapter = async () => { throw Object.assign(new Error("Internal provider data"), { code: "ECONNABORTED" }); };
  await assert.rejects(askAi(messages), { status: 504, message: "The AI service could not respond. Please retry." });
});

test("requests strict structured outputs from both providers and rejects truncated setup replies", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const envKeys = ["SARVAM_API_KEY", "SARVAM_MODEL", "OPENROUTER_API_KEY"];
  const original = envKeys.map((key) => [key, process.env[key]]);
  const adapter = axios.defaults.adapter;
  t.after(() => {
    axios.defaults.adapter = adapter;
    for (const [key, value] of original) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const messages = [{ role: "user", content: "Mock interview setup" }];
  const responseSchema = { name: "setup", schema: { type: "object", properties: {} } };
  const format = { type: "json_schema", json_schema: { ...responseSchema, strict: true } };
  process.env.OPENROUTER_API_KEY = "mock-openrouter";
  delete process.env.SARVAM_API_KEY;
  axios.defaults.adapter = async (config) => {
    const request = JSON.parse(config.data);
    assert.equal(new URL(config.url).hostname, "openrouter.ai");
    assert.deepEqual(request.response_format, format);
    assert.deepEqual(request.provider, { require_parameters: true });
    return { data: { choices: [{ message: { content: "{}" } }] }, status: 200 };
  };
  assert.equal(await askAi(messages, { responseSchema }), "{}");

  process.env.SARVAM_API_KEY = "mock-sarvam";
  process.env.SARVAM_MODEL = "sarvam-105b";
  axios.defaults.adapter = async (config) => {
    const request = JSON.parse(config.data);
    assert.equal(new URL(config.url).hostname, "api.sarvam.ai");
    assert.deepEqual(request.response_format, format);
    assert.equal(request.reasoning_effort, null);
    assert.equal(request.provider, undefined);
    return { data: { choices: [{ finish_reason: "length", message: { content: "incomplete" } }] }, status: 200 };
  };
  await assert.rejects(askAi(messages, { responseSchema }),
    { status: 502, message: "The AI service returned an incomplete response. Please retry." });
  assert.deepEqual(warn.mock.calls.at(-1).arguments, ["AI setup provider request failed",
    { operation: "setup", provider: "sarvam", reason: "truncated_output" }]);

  axios.defaults.adapter = async () => {
    throw Object.assign(new Error("synthetic secret from provider"), { response: { status: 400 } });
  };
  await assert.rejects(askAi(messages, { responseSchema }), { status: 502 });
  assert.deepEqual(warn.mock.calls.at(-1).arguments, ["AI setup provider request failed",
    { operation: "setup", provider: "sarvam", reason: "request_failed", status: 400 }]);
  assert.doesNotMatch(JSON.stringify(warn.mock.calls.map((call) => call.arguments)), /synthetic secret/);
});
