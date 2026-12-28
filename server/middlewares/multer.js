import multer from "multer";
import { HttpError } from "./errors.js";

const parseResume = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 0, parts: 2 },
  fileFilter: (req, file, callback) => {
    if (file.mimetype !== "application/pdf") return callback(new HttpError(415, "Upload a PDF resume."));
    callback(null, true);
  },
}).single("resume");

export function uploadResume(req, res, next) {
  const disconnect = () => req.releaseWorkSlot?.();
  res.once("close", disconnect);
  parseResume(req, res, (error) => {
    res.off("close", disconnect);
    if (error) req.releaseWorkSlot?.();
    if (res.destroyed) return;
    next(error);
  });
}
