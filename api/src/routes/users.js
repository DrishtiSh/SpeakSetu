import { Router } from "express";
import { pool } from "../db/pool.js";
import { requireAuth } from "../auth.js";

export const usersRouter = Router();
usersRouter.use(requireAuth);

// GET /api/users/search?q=... -> people to invite.
//
// Privacy note: a partial-text search is only run against display names, so
// no one can enumerate other users' email addresses by substring-guessing.
// Searching by someone's *exact* full email still finds their account (you
// already know the email in that case), but emails are never returned in
// the response — only the name, so the picker can't be used to harvest them.
usersRouter.get("/search", async (req, res) => {
  const q = (req.query.q ?? "").trim();
  if (q.length < 2) return res.json([]);

  const isEmailQuery = q.includes("@");
  const { rows } = await pool.query(
    isEmailQuery
      ? `SELECT id, display_name FROM users WHERE id != $1 AND email = $2 AND is_guest = false LIMIT 10`
      : `SELECT id, display_name FROM users WHERE id != $1 AND display_name ILIKE $2 AND is_guest = false ORDER BY display_name ASC LIMIT 10`,
    isEmailQuery ? [req.user.id, q.toLowerCase()] : [req.user.id, `%${q}%`]
  );
  res.json(rows);
});
