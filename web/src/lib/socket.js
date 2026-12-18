import { io } from "socket.io-client";

const SOCKET_URL = import.meta.env.VITE_API_BASE ?? "http://localhost:4000";

// Call .connect() from the page that needs it (Lobby.jsx, Call.jsx) on mount,
// not here, so each page controls its own connection lifetime.
export function connectSocket(token) {
  return io(SOCKET_URL, { autoConnect: false, auth: { token } });
}
