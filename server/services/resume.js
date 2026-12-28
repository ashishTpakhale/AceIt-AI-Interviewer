import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { HttpError } from "../middlewares/errors.js";
import { redactResume } from "./interviewAi.js";

const pdfRoot = dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"));

export async function extractResume(file, signal) {
  if (!file) throw new HttpError(400, "Upload a PDF resume.");
  if (file.mimetype !== "application/pdf" || !/^%PDF-[12]\.\d/.test(file.buffer.toString("ascii", 0, 8))) {
    throw new HttpError(415, "Upload a valid PDF resume.");
  }
  const task = pdfjs.getDocument({
    data: new Uint8Array(file.buffer), isEvalSupported: false, stopAtErrors: true, useSystemFonts: false,
    standardFontDataUrl: join(pdfRoot, "standard_fonts") + "/",
  });
  let cleanup;
  const destroy = () => cleanup ??= task.destroy().catch(() => {});
  const timeout = AbortSignal.timeout(8_000);
  const deadline = signal ? AbortSignal.any([signal, timeout]) : timeout;
  deadline.addEventListener("abort", destroy, { once: true });
  try {
    deadline.throwIfAborted();
    const pdf = await task.promise;
    if (pdf.numPages > 12) throw new HttpError(413, "Use a resume with 12 pages or fewer.");
    let text = "";
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      deadline.throwIfAborted();
      const page = await pdf.getPage(pageNumber);
      const reader = page.streamTextContent().getReader();
      try {
        let chunk = await reader.read();
        while (!chunk.done) {
          for (const item of chunk.value.items) {
            if (typeof item.str === "string") text += " " + item.str;
            if (text.length > 20_000) throw new HttpError(413, "The resume contains too much text.");
          }
          chunk = await reader.read();
        }
      } finally {
        await reader.cancel().catch(() => {});
        reader.releaseLock();
        page.cleanup();
      }
    }
    text = text.replace(/\s+/g, " ").trim();
    if (!text) throw new HttpError(422, "The PDF has no readable text.");
    return redactResume(text);
  } catch (error) {
    if (error instanceof HttpError) throw error;
    if (deadline.aborted) throw new HttpError(422, "Resume processing did not finish.");
    throw new HttpError(422, "The PDF could not be read. Use an unencrypted PDF with selectable text.");
  } finally {
    deadline.removeEventListener("abort", destroy);
    await destroy();
  }
}
