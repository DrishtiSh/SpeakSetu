import { Router } from "express";

export const roomsRouter = Router();

// POST /api/rooms -> { title } => { id, link }
roomsRouter.post("/", (req, res) => {
  res.status(501).json({ error: "not implemented" });
});

// GET /api/rooms -> my past calls
roomsRouter.get("/", (req, res) => {
  res.status(501).json({ error: "not implemented" });
});

// GET /api/rooms/:id -> call details and status
roomsRouter.get("/:id", (req, res) => {
  res.status(501).json({ error: "not implemented" });
});

// POST /api/rooms/:id/token -> LiveKit access token for this person
roomsRouter.post("/:id/token", (req, res) => {
  // TODO: use livekit-server-sdk's AccessToken, grant join on req.params.id's livekit_room.
  res.status(501).json({ error: "not implemented" });
});

// GET /api/rooms/:id/transcript?q= -> captions + chat in time order, optional search
roomsRouter.get("/:id/transcript", (req, res) => {
  res.status(501).json({ error: "not implemented" });
});

// GET /api/rooms/:id/summary -> the AI summary
roomsRouter.get("/:id/summary", (req, res) => {
  res.status(501).json({ error: "not implemented" });
});
