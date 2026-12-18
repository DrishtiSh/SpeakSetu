import { Router } from "express";
import { pool } from "../db/pool.js";
import { requireAuth } from "../auth.js";

export const usersRouter = Router();
usersRouter.use(requireAuth);

// GET /api/users/search?q=... -> people to invite, matched by display name or email
usersRouter.get("/search", async (req, res) => {
  const q = (req.query.q ?? "").trim();
  if (q.length < 2) return res.json([]);

  const { rows } = await pool.query(
    `SELECT id, display_name, email FROM users
     WHERE id != $1 AND (display_name ILIKE $2 OR email ILIKE $2)
     ORDER BY display_name ASC
     LIMIT 10`,
    [req.user.id, `%${q}%`]
  );
  res.json(rows);
});
