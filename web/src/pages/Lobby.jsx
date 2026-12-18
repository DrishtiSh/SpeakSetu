import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Video, Loader2, XCircle, AlertTriangle, CalendarX, User } from "lucide-react";
import { connectSocket } from "../lib/socket.js";
import { getToken, joinAsGuest } from "../lib/auth.js";
import { apiFetch } from "../lib/api.js";
import { usePageTitle } from "../lib/usePageTitle.js";
import Button from "../components/ui/Button.jsx";
import Input from "../components/ui/Input.jsx";
import Card from "../components/ui/Card.jsx";
import Logo from "../components/Logo.jsx";
import ThemeToggle from "../components/ThemeToggle.jsx";

export default function Lobby() {
  const { roomId } = useParams();
  const navigate = useNavigate();
  // "need_auth" | "connecting" | "waiting" | "denied" | "not_found" | "ended" | "cancelled" | "error"
  const [status, setStatus] = useState(getToken() ? "connecting" : "need_auth");
  const [room, setRoom] = useState(null);
  const socketRef = useRef(null);
  usePageTitle("Lobby");

  function connectAndJoin() {
    const token = getToken();
    if (!token) {
      setStatus("need_auth");
      return undefined;
    }

    setStatus("connecting");
    apiFetch(`/api/rooms/${roomId}`)
      .then(setRoom)
      .catch(() => {});

    const socket = connectSocket(token);
    socketRef.current = socket;

    socket.on("connect_error", () => setStatus("error"));
    socket.on("call_ended", () => navigate("/?callEnded=1"));

    socket.on("join_result", (result) => {
      if (result.status === "admitted") navigate(`/rooms/${roomId}/call`);
      else setStatus(result.status); // "waiting" | "denied" | "not_found" | "ended" | "cancelled"
    });

    socket.connect();
    socket.emit("join_room", { roomId });

    return socket;
  }

  useEffect(() => {
    const socket = connectAndJoin();
    return () => socket?.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId, navigate]);

  function leave() {
    socketRef.current?.disconnect();
    navigate("/");
  }

  function retry() {
    socketRef.current?.disconnect();
    connectAndJoin();
  }

  const startsAt =
    room?.scheduled_for && room.status === "waiting" && new Date(room.scheduled_for) > new Date()
      ? new Date(room.scheduled_for).toLocaleString([], { dateStyle: "medium", timeStyle: "short", timeZoneName: "short" })
      : null;

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-ink-50 px-6 dark:bg-ink-950">
      <div className="mb-8 flex items-center gap-3">
        <Logo hindi />
        <ThemeToggle />
      </div>

      <Card className="w-full max-w-md p-8 text-center animate-fade-in" aria-live="polite">
        {status === "need_auth" ? (
          <GuestEntry
            roomId={roomId}
            onJoined={() => connectAndJoin()}
            onUseAccount={() => navigate(`/?next=/rooms/${roomId}/lobby`)}
          />
        ) : status === "denied" ? (
          <>
            <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-rose-50 text-rose-600 dark:bg-rose-500/10 dark:text-rose-400">
              <XCircle className="h-5 w-5" aria-hidden="true" />
            </span>
            <p className="mt-4 font-medium text-ink-800 dark:text-white">The host didn't let you in</p>
            <p className="mt-1 text-sm text-ink-600 dark:text-ink-400">You can try again later.</p>
            <Button variant="secondary" className="mt-6 w-full" onClick={leave}>
              Back home
            </Button>
          </>
        ) : status === "not_found" ? (
          <>
            <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-amber-50 text-amber-600 dark:bg-amber-500/10 dark:text-amber-400">
              <AlertTriangle className="h-5 w-5" aria-hidden="true" />
            </span>
            <p className="mt-4 font-medium text-ink-800 dark:text-white">This call doesn't exist</p>
            <p className="mt-1 text-sm text-ink-600 dark:text-ink-400">Check the link and try again.</p>
            <Button variant="secondary" className="mt-6 w-full" onClick={leave}>
              Back home
            </Button>
          </>
        ) : status === "ended" ? (
          <>
            <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-ink-100 text-ink-600 dark:bg-ink-800 dark:text-ink-400">
              <CalendarX className="h-5 w-5" aria-hidden="true" />
            </span>
            <p className="mt-4 font-medium text-ink-800 dark:text-white">This call has ended</p>
            <p className="mt-1 text-sm text-ink-600 dark:text-ink-400">The host ended it for everyone.</p>
            <Button variant="secondary" className="mt-6 w-full" onClick={leave}>
              Back home
            </Button>
          </>
        ) : status === "cancelled" ? (
          <>
            <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-ink-100 text-ink-600 dark:bg-ink-800 dark:text-ink-400">
              <CalendarX className="h-5 w-5" aria-hidden="true" />
            </span>
            <p className="mt-4 font-medium text-ink-800 dark:text-white">This call was cancelled</p>
            <p className="mt-1 text-sm text-ink-600 dark:text-ink-400">The host cancelled it before it started.</p>
            <Button variant="secondary" className="mt-6 w-full" onClick={leave}>
              Back home
            </Button>
          </>
        ) : status === "error" ? (
          <>
            <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-rose-50 text-rose-600 dark:bg-rose-500/10 dark:text-rose-400">
              <AlertTriangle className="h-5 w-5" aria-hidden="true" />
            </span>
            <p className="mt-4 font-medium text-ink-800 dark:text-white">Couldn't connect</p>
            <p className="mt-1 text-sm text-ink-600 dark:text-ink-400">Check your connection and try again.</p>
            <div className="mt-6 flex gap-3">
              <Button variant="secondary" className="flex-1" onClick={leave}>
                Back home
              </Button>
              <Button variant="primary" className="flex-1" onClick={retry}>
                Try again
              </Button>
            </div>
          </>
        ) : (
          <>
            <div className="mx-auto flex aspect-video w-full items-center justify-center rounded-xl bg-ink-900">
              <Video className="h-8 w-8 text-ink-600" aria-hidden="true" />
            </div>

            {room?.title && <p className="mt-4 truncate font-medium text-ink-800 dark:text-white">{room.title}</p>}
            {startsAt && <p className="mt-1 text-sm text-ink-600 dark:text-ink-400">Starts at {startsAt}</p>}

            <div className="mt-6 flex items-center justify-center gap-2 text-ink-700 dark:text-ink-200">
              <Loader2 className="h-4 w-4 animate-spin text-brand-600" aria-hidden="true" />
              <p className="font-medium">
                {status === "waiting" ? "Waiting for the host to let you in" : "Connecting…"}
              </p>
            </div>
            {status === "waiting" && (
              <p className="mt-1 text-sm text-ink-600 dark:text-ink-400">
                You'll join the call as soon as they let you in.
              </p>
            )}

            <Button variant="secondary" className="mt-6 w-full" onClick={leave}>
              Cancel
            </Button>
          </>
        )}
      </Card>
    </main>
  );
}

function GuestEntry({ onJoined, onUseAccount }) {
  const [name, setName] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  async function handleSubmit(e) {
    e.preventDefault();
    if (!name.trim()) return;
    setLoading(true);
    setError(null);
    try {
      await joinAsGuest(name.trim());
      onJoined();
    } catch (err) {
      setError(err.message);
      setLoading(false);
    }
  }

  return (
    <>
      <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-brand-50 text-brand-600 dark:bg-brand-500/10 dark:text-brand-300">
        <User className="h-5 w-5" aria-hidden="true" />
      </span>
      <p className="mt-4 font-medium text-ink-800 dark:text-white">Join this call</p>
      <p className="mt-1 text-sm text-ink-600 dark:text-ink-400">Enter your name to join as a guest — no account needed.</p>
      <form onSubmit={handleSubmit} className="mt-5 space-y-3 text-left">
        <Input
          autoFocus
          required
          placeholder="Your name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          aria-label="Your name"
        />
        {error && <p className="text-sm text-rose-600 dark:text-rose-400">{error}</p>}
        <Button type="submit" loading={loading} className="w-full">
          Join as guest
        </Button>
      </form>
      <button
        type="button"
        onClick={onUseAccount}
        className="mt-4 text-sm font-medium text-ink-600 hover:text-brand-700 dark:text-ink-400 dark:hover:text-brand-400"
      >
        Have a SpeakSetu account? Log in instead
      </button>
    </>
  );
}
