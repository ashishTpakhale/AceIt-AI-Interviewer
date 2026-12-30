import axios from "axios";
import { HttpError } from "../middlewares/errors.js";

function logSetupProviderFailure(responseSchema, isSarvam, reason, status) {
  if (!responseSchema) return;
  console.warn("AI setup provider request failed", {
    operation: responseSchema.name, provider: isSarvam ? "sarvam" : "openrouter", reason,
    ...(Number.isInteger(status) && { status }),
  });
}

export async function askAi(messages, { maxTokens = 700, signal, responseSchema } = {}) {
  const sarvamKey = process.env.SARVAM_API_KEY?.trim();
  const apiKey = sarvamKey || process.env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) throw new HttpError(503, "AI service is unavailable.");
  const isSarvam = Boolean(sarvamKey);
  const endpoint = isSarvam
    ? "https://api.sarvam.ai/v1/chat/completions"
    : "https://openrouter.ai/api/v1/chat/completions";
  const model = isSarvam ? process.env.SARVAM_MODEL || "sarvam-105b" : "openai/gpt-4o-mini";
  const headers = isSarvam ? { "api-subscription-key": apiKey } : { Authorization: `Bearer ${apiKey}` };
  const request = { model, messages, max_tokens: maxTokens };
  if (responseSchema) {
    request.response_format = { type: "json_schema", json_schema: { ...responseSchema, strict: true } };
    if (!isSarvam) request.provider = { require_parameters: true };
    if (isSarvam && model === "sarvam-105b") request.reasoning_effort = null;
  }
  let response;
  try {
    response = await axios.post(endpoint, request, {
      headers, timeout: 20_000, signal, maxRedirects: 0, maxBodyLength: 48 * 1024, maxContentLength: 128 * 1024,
    });
  } catch (error) {
    const timeout = error.code === "ECONNABORTED" || error.code === "ETIMEDOUT";
    logSetupProviderFailure(responseSchema, isSarvam, timeout ? "timeout" : "request_failed", error.response?.status);
    throw new HttpError(timeout ? 504 : 502, "The AI service could not respond. Please retry.");
  }
  const choice = response.data?.choices?.[0];
  if (responseSchema && choice?.finish_reason === "length") {
    logSetupProviderFailure(responseSchema, isSarvam, "truncated_output");
    throw new HttpError(502, "The AI service returned an incomplete response. Please retry.");
  }
  const content = choice?.message?.content;
  if (typeof content !== "string" || !content.trim() || content.length > 12_000) {
    logSetupProviderFailure(responseSchema, isSarvam, "invalid_output");
    throw new HttpError(502, "The AI service returned an invalid response. Please retry.");
  }
  return content.trim();
}
