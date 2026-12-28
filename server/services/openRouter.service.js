import axios from "axios";
import { HttpError } from "../middlewares/errors.js";

export async function askAi(messages, { maxTokens = 700, signal } = {}) {
  const sarvamKey = process.env.SARVAM_API_KEY?.trim();
  const apiKey = sarvamKey || process.env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) throw new HttpError(503, "AI service is unavailable.");
  const isSarvam = Boolean(sarvamKey);
  const endpoint = isSarvam
    ? "https://api.sarvam.ai/v1/chat/completions"
    : "https://openrouter.ai/api/v1/chat/completions";
  const model = isSarvam ? process.env.SARVAM_MODEL || "sarvam-105b" : "openai/gpt-4o-mini";
  const headers = isSarvam ? { "api-subscription-key": apiKey } : { Authorization: `Bearer ${apiKey}` };
  let response;
  try {
    response = await axios.post(endpoint, { model, messages, max_tokens: maxTokens }, {
      headers, timeout: 20_000, signal, maxRedirects: 0, maxBodyLength: 48 * 1024, maxContentLength: 128 * 1024,
    });
  } catch (error) {
    const timeout = error.code === "ECONNABORTED" || error.code === "ETIMEDOUT";
    throw new HttpError(timeout ? 504 : 502, "The AI service could not respond. Please retry.");
  }
  const content = response.data?.choices?.[0]?.message?.content;
  if (typeof content !== "string" || !content.trim() || content.length > 12_000) {
    throw new HttpError(502, "The AI service returned an invalid response. Please retry.");
  }
  return content.trim();
}
