import { Router, raw } from "express";
import { WebhookReceiver } from "livekit-server-sdk";
import { pool } from "../db/pool.js";
import { getIo } from "../io.js";
import { generateSummaryForRoom } from "../jobs/generateSummary.js";

export const webhooksRouter = Router();

const receiver = new WebhookReceiver(process.env.LIVEKIT_API_KEY, process.env.LIVEKIT_API_SECRET);

// LiveKit signs the raw request body, so this route needs the exact bytes as
// sent, not the parsed object express.json() would give it — it's mounted in
// index.js ahead of the app's blanket express.json() for that reason, with
// its own raw-body parser here.
webhooksRouter.post("/livekit", raw({ type: "*/*" }), async (req, res) => {
  let event;
  try {
    event = await receiver.receive(req.body.toString("utf8"), req.headers.authorization);
  } catch (err) {
    return res.status(401).json({ error: "invalid signature" });
  }

  if (event.event === "room_finished") {
    const livekitRoom = event.room?.name;
    if (livekitRoom) {
      const { rows } = await pool.query(
        `UPDATE rooms SET status = 'ended', ended_at = now()
         WHERE livekit_room = $1 AND status != 'ended'
         RETURNING id`,
        [livekitRoom]
      );
      const room = rows[0];
      // Covers the case everyone leaves without the host pressing "End call" —
      // the room would otherwise stay "Live" forever.
      if (room) {
        getIo()?.to(`room:${room.id}`).emit("call_ended");
        generateSummaryForRoom(room.id).catch((err) => console.error("[generateSummary] failed:", err));
      }
    }
  }

  res.status(200).json({ received: true });
});
