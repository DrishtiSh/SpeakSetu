import { Router } from "express";

export const authRouter = Router();

// POST /api/auth/register -> { email, password, displayName, spokenLanguage } => { token, user }
authRouter.post("/register", (req, res) => {
  res.status(501).json({ error: "not implemented" });
});

// POST /api/auth/login -> { email, password } => { token, user }
authRouter.post("/login", (req, res) => {
  res.status(501).json({ error: "not implemented" });
});
