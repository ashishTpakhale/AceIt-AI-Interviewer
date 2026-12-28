export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function handleError(error, req, res, next) {
  if (res.headersSent) return next(error);
  if (error instanceof HttpError) {
    if (error.status >= 500) console.error("API request failed", { status: error.status });
    return res.status(error.status).json({ message: error.message });
  }
  if (error.code === "LIMIT_FILE_SIZE" || error.type === "entity.too.large") {
    return res.status(413).json({ message: "The upload or request body is too large." });
  }
  if (error.name === "MulterError" || error.type === "entity.parse.failed") {
    return res.status(400).json({ message: "Invalid request body." });
  }
  console.error("Unexpected API error", { method: req.method });
  return res.status(500).json({ message: "Something went wrong. Please try again." });
}
