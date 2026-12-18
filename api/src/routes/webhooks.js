import { Router } from "express";

export const webhooksRouter = Router();

// POST /api/webhooks/livekit -> room_started / room_finished events.
// TODO: verify LiveKit's webhook signature (WebhookReceiver from livekit-server-sdk)
// before trusting the payload.
webhooksRouter.post("/livekit", (req, res) => {
  res.status(501).json({ error: "not implemented" });
});
