// Socket.IO event registration. The JWT in the connection's `auth.token` must be
// verified (see TODO in registerSockets) before any event below is accepted.
//
// Events, per architecture doc:
//   join_room                 browser -> server   { roomId }
//   presence                  server -> browsers  who's in the call, muted, hand raised
//   lobby_request/admit/deny  both                host lets people in from the lobby
//   caption                   server -> browsers  { speakerId, segmentId, text, isFinal, lang }
//   chat_message               both                { text } out; { id, userId, text, at } back
//   typed_speech                both                { text, lang }
//   raise_hand/lower_hand       both                { userId }
//   set_language                browser -> server   { lang }, forwarded to captions service via Redis

export function registerSockets(io) {
  io.use((socket, next) => {
    // TODO: verify socket.handshake.auth.token (JWT) before allowing the connection.
    next();
  });

  io.on("connection", (socket) => {
    socket.on("join_room", (_payload) => {
      // TODO: join the Socket.IO room, broadcast presence.
    });

    socket.on("chat_message", (_payload) => {
      // TODO: persist to `messages`, broadcast to the room.
    });

    socket.on("typed_speech", (_payload) => {
      // TODO: persist, broadcast for client-side speechSynthesis read-aloud.
    });

    socket.on("raise_hand", (_payload) => {
      // TODO: broadcast to the room.
    });

    socket.on("lower_hand", (_payload) => {
      // TODO: broadcast to the room.
    });

    socket.on("set_language", (_payload) => {
      // TODO: forward to the captions service via Redis.
    });
  });
}

// TODO: subscribe to Redis channel `captions:<roomId>` per active room and
// re-emit as a `caption` event to that room's Socket.IO clients.
export function subscribeToCaptions(_io, _subClient) {}
