import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Video, Loader2, XCircle, AlertTriangle } from "lucide-react";
import { connectSocket } from "../lib/socket.js";
import { getToken } from "../lib/auth.js";
import Button from "../components/ui/Button.jsx";
import Card from "../components/ui/Card.jsx";
import Logo from "../components/Logo.jsx";
import ThemeToggle from "../components/ThemeToggle.jsx";

export default function Lobby() {
  const { roomId } = useParams();
  const navigate = useNavigate();
  // "connecting" | "waiting" | "denied" | "not_found" | "error"
  const [status, setStatus] = useState("connecting");
  const socketRef = useRef(null);

  useEffect(() => {
    const token = getToken();
    if (!token) {
      navigate(`/?next=/rooms/${roomId}/lobby`);
      return;
    }

    const socket = connectSocket(token);
    socketRef.current = socket;

    socket.on("connect_error", () => setStatus("error"));

    socket.on("join_result", (result) => {
      if (result.status === "admitted") navigate(`/rooms/${roomId}/call`);
      else setStatus(result.status); // "waiting" | "denied" | "not_found"
    });

    socket.connect();
    socket.emit("join_room", { roomId });

    return () => socket.disconnect();
  }, [roomId, navigate]);

  function leave() {
    socketRef.current?.disconnect();
    navigate("/");
  }

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-ink-50 px-6 dark:bg-ink-950">
      <div className="mb-8 flex items-center gap-3">
        <Logo hindi />
        <ThemeToggle />
      </div>

      <Card className="w-full max-w-md p-8 text-center animate-fade-in">
        {status === "denied" ? (
          <>
            <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-rose-50 text-rose-600 dark:bg-rose-500/10 dark:text-rose-400">
              <XCircle className="h-5 w-5" aria-hidden="true" />
            </span>
            <p className="mt-4 font-medium text-ink-800 dark:text-white">The host didn't let you in</p>
            <p className="mt-1 text-sm text-ink-500 dark:text-ink-400">You can try again later.</p>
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
            <p className="mt-1 text-sm text-ink-500 dark:text-ink-400">Check the link and try again.</p>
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
            <p className="mt-1 text-sm text-ink-500 dark:text-ink-400">Check your connection and try again.</p>
            <Button variant="secondary" className="mt-6 w-full" onClick={leave}>
              Back home
            </Button>
          </>
        ) : (
          <>
            <div className="mx-auto flex aspect-video w-full items-center justify-center rounded-xl bg-ink-900">
              <Video className="h-8 w-8 text-ink-500" aria-hidden="true" />
            </div>

            <div className="mt-6 flex items-center justify-center gap-2 text-ink-700 dark:text-ink-200">
              <Loader2 className="h-4 w-4 animate-spin text-brand-600" aria-hidden="true" />
              <p className="font-medium">
                {status === "waiting" ? "Waiting for the host to let you in" : "Connecting…"}
              </p>
            </div>
            <p className="mt-1 text-sm text-ink-500 dark:text-ink-400">
              You'll join the call as soon as they admit you.
            </p>

            <Button variant="secondary" className="mt-6 w-full" onClick={leave}>
              Leave lobby
            </Button>
          </>
        )}
      </Card>
    </main>
  );
}
