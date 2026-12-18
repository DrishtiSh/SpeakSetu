import { Router } from "express";
import { pool } from "../db/pool.js";
import { hashPassword, comparePassword, requireAuth } from "../auth.js";

export const accountRouter = Router();
accountRouter.use(requireAuth);

accountRouter.get("/", async (req, res) => {
  const { rows } = await pool.query(
    "SELECT id, email, display_name, spoken_language, caption_settings, is_guest FROM users WHERE id = $1",
    [req.user.id]
  );
  if (rows.length === 0) return res.status(404).json({ error: "account not found" });
  res.json(rows[0]);
});

// PATCH /api/account -> { displayName?, spokenLanguage?, captionSettings? }
accountRouter.patch("/", async (req, res) => {
  const { displayName, spokenLanguage, captionSettings } = req.body ?? {};
  if (displayName != null && !displayName.trim()) {
    return res.status(400).json({ error: "displayName can't be empty" });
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
  if (req.user.isGuest) return res.status(400).json({ error: "guest accounts don't have a password" });

  const { currentPassword, newPassword } = req.body ?? {};
  if (!currentPassword || !newPassword) {
    return res.status(400).json({ error: "currentPassword and newPassword are required" });
  }
  if (newPassword.length < 8) {
    return res.status(400).json({ error: "password must be at least 8 characters" });
  }

  const { rows } = await pool.query("SELECT password_hash FROM users WHERE id = $1", [req.user.id]);
  const user = rows[0];
  if (!user || !(await comparePassword(currentPassword, user.password_hash))) {
    return res.status(401).json({ error: "current password is incorrect" });
  }

  const passwordHash = await hashPassword(newPassword);
  await pool.query("UPDATE users SET password_hash = $1 WHERE id = $2", [passwordHash, req.user.id]);
  res.json({ message: "Password updated." });
});
