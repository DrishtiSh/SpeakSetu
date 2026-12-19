import { Router } from "express";
import { pool } from "../db/pool.js";
import { hashPassword, comparePassword, requireAuth, signToken } from "../auth.js";

export const accountRouter = Router();
accountRouter.use(requireAuth);

accountRouter.get("/", async (req, res) => {
  const { rows } = await pool.query(
    "SELECT id, email, display_name, spoken_language, caption_settings, is_guest FROM users WHERE id = $1",
    [req.user.id]
  );
  if (rows.length === 0) return res.status(404).json({ error: "account_not_found" });
  res.json(rows[0]);
});

const SPOKEN_LANGUAGES = ["en", "hi"];
const CAPTION_TEXT_SIZES = ["sm", "md", "lg"];

function isValidCaptionSettings(captionSettings) {
  if (captionSettings == null) return true;
  if (typeof captionSettings !== "object" || Array.isArray(captionSettings)) return false;
  const { language, enabled, textSize, ...rest } = captionSettings;
  if (Object.keys(rest).length > 0) return false;
  if (language !== undefined && !SPOKEN_LANGUAGES.includes(language)) return false;
  if (enabled !== undefined && typeof enabled !== "boolean") return false;
  if (textSize !== undefined && !CAPTION_TEXT_SIZES.includes(textSize)) return false;
  return true;
}

// PATCH /api/account -> { displayName?, spokenLanguage?, captionSettings? }
accountRouter.patch("/", async (req, res) => {
  const { displayName, spokenLanguage, captionSettings } = req.body ?? {};
  if (displayName != null && !displayName.trim()) {
    return res.status(400).json({ error: "name_required" });
  }
  if (displayName != null && displayName.trim().length > 80) {
    return res.status(400).json({ error: "name_too_long" });
  }
  if (spokenLanguage != null && !SPOKEN_LANGUAGES.includes(spokenLanguage)) {
    return res.status(400).json({ error: "invalid_language" });
  }
  if (!isValidCaptionSettings(captionSettings)) {
    return res.status(400).json({ error: "invalid_caption_settings" });
  }

  const { rows } = await pool.query(
    `UPDATE users SET
       display_name = COALESCE($2, display_name),
       spoken_language = COALESCE($3, spoken_language),
       caption_settings = COALESCE($4, caption_settings)
     WHERE id = $1
     RETURNING id, email, display_name, spoken_language, caption_settings, is_guest`,
    [req.user.id, displayName?.trim(), spokenLanguage, captionSettings ? JSON.stringify(captionSettings) : null]
  );
  res.json(rows[0]);
});

// POST /api/account/change-password -> { currentPassword, newPassword }
accountRouter.post("/change-password", async (req, res) => {
  if (req.user.isGuest) return res.status(400).json({ error: "guest_no_password" });

  const { currentPassword, newPassword } = req.body ?? {};
  if (!currentPassword || !newPassword) {
    return res.status(400).json({ error: "password_change_fields_required" });
  }
  if (newPassword.length < 8) {
    return res.status(400).json({ error: "password_too_short" });
  }

  const { rows } = await pool.query(
    "SELECT email, display_name, is_guest, password_hash FROM users WHERE id = $1",
    [req.user.id]
  );
  const user = rows[0];
  if (!user || !(await comparePassword(currentPassword, user.password_hash))) {
    return res.status(401).json({ error: "wrong_current_password" });
  }

  const passwordHash = await hashPassword(newPassword);
  // Bumping password_changed_at invalidates every token already issued for
  // this account (other devices included) the next time it's checked — so
  // hand back a fresh token here, or this request's own session would be
  // logged out too. Timestamped from Node (not SQL now()) so it shares the
  // same clock as signToken's issuedAtMs, with no cross-clock skew risk of
  // rejecting the very token being issued to replace it.
  await pool.query("UPDATE users SET password_hash = $1, password_changed_at = $2 WHERE id = $3", [
    passwordHash,
    new Date(),
    req.user.id,
  ]);
  const token = signToken({ id: req.user.id, email: user.email, display_name: user.display_name, is_guest: user.is_guest });
  res.json({ message: "Password updated.", token });
});
