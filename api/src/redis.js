import { Redis } from "ioredis";

// Separate connections: the Socket.IO adapter needs its own pub/sub pair between
// API instances, and listening for the captions service's "captions:<roomId>"
// channels needs another subscriber (a client in subscribe mode can't also
// run normal commands).
export const pubClient = new Redis(process.env.REDIS_URL);
export const subClient = pubClient.duplicate();
export const captionsSubClient = pubClient.duplicate();

// Without a listener, an "error" event (e.g. Redis briefly unreachable)
// is an unhandled EventEmitter error and crashes the process.
for (const client of [pubClient, subClient, captionsSubClient]) {
  client.on("error", (err) => console.error("[redis]", err.message));
}
