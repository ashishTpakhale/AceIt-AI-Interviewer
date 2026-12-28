import User from "../models/user.model.js";
import { HttpError } from "../middlewares/errors.js";
import { publicUser } from "../services/accounts.js";

export async function getCurrentUser(req, res) {
  const user = await User.findById(req.userId).select("name email credits");
  if (!user) throw new HttpError(401, "Sign in to continue.");
  res.json(publicUser(user));
}
