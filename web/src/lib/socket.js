import { io } from "socket.io-client";

const SOCKET_URL = import.meta.env.VITE_API_BASE ?? "http://localhost:4000";

// TODO: pass the JWT via `auth: { token }` once auth exists; call connect()
// from the Call page on mount, not at module load.
export function connectSocket(token) {
  return io(SOCKET_URL, { autoConnect: false, auth: { token } });
}
