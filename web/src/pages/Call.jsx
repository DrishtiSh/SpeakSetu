import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  ControlBar,
  GridLayout,
  LiveKitRoom,
  ParticipantTile,
  RoomAudioRenderer,
  useTracks,
} from "@livekit/components-react";
import { Track } from "livekit-client";
import { AlertTriangle, Loader2, MessageSquare, Hand, X, Volume2, Send, Mic } from "lucide-react";
import "@livekit/components-styles";

import { apiFetch } from "../lib/api.js";
import { getToken as getAuthToken, getUser } from "../lib/auth.js";
import { connectSocket } from "../lib/socket.js";
import { playChime } from "../lib/chime.js";
import Logo from "../components/Logo.jsx";
import Button from "../components/ui/Button.jsx";
import Badge from "../components/ui/Badge.jsx";

// TODO (Milestone 2+): live captions under each tile.
export default function Call() {
  const { roomId } = useParams();
  const navigate = useNavigate();
  const user = getUser();
  const socketRef = useRef(null);
  const readAloudRef = useRef(true);

  const [room, setRoom] = useState(null);
  const [connection, setConnection] = useState(null); // { token, url }
  const [error, setError] = useState(null);

  const [panelOpen, setPanelOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const [messages, setMessages] = useState([]);
  const [chatInput, setChatInput] = useState("");
  const [raisedHands, setRaisedHands] = useState([]); // [{ userId, displayName }]
  const [readAloud, setReadAloud] = useState(true);
  const [toast, setToast] = useState(null);

  useEffect(() => {
    readAloudRef.current = readAloud;
  }, [readAloud]);

  useEffect(() => {
    const token = getAuthToken();
    if (!token) {
      navigate(`/?next=/rooms/${roomId}/lobby`);
      return;
    }

    function receiveMessage(msg, kind) {
      setMessages((prev) => [...prev, { ...msg, kind }]);
      setPanelOpen((open) => {
        if (!open) setUnread((n) => n + 1);
        return open;
      });
      if (kind === "typed_speech" && readAloudRef.current && msg.userId !== user?.id && "speechSynthesis" in window) {
        const utterance = new SpeechSynthesisUtterance(msg.text);
        utterance.lang = msg.lang === "hi" ? "hi-IN" : "en-US";
        window.speechSynthesis.speak(utterance);
      }
    }

    const socket = connectSocket(token);
    socketRef.current = socket;

    // Re-joins on every connect, including Socket.IO's own reconnects after a
    // dropped connection — join_room is idempotent server-side.
    socket.on("connect", () => socket.emit("join_room", { roomId }));

    socket.on("join_result", (result) => {
      if (result.status !== "admitted") {
        // Direct link or a refresh landed here before admission — the lobby
        // owns that wait/deny flow, so hand off to it instead of duplicating it.
        navigate(`/rooms/${roomId}/lobby`);
        return;
      }
      Promise.all([apiFetch(`/api/rooms/${roomId}`), apiFetch(`/api/rooms/${roomId}/token`, { method: "POST" })])
        .then(([roomInfo, tokenInfo]) => {
          setRoom(roomInfo);
          setConnection(tokenInfo);
        })
        .catch((err) => setError(err.message));
    });

    socket.on("chat_message", (msg) => receiveMessage(msg, "chat"));
    socket.on("typed_speech", (msg) => receiveMessage(msg, "typed_speech"));

    socket.on("raise_hand", (who) => {
      setRaisedHands((prev) => (prev.some((p) => p.userId === who.userId) ? prev : [...prev, who]));
      if (who.userId !== user?.id) {
        playChime();
        setToast(`${who.displayName} raised their hand`);
        setTimeout(() => setToast(null), 4000);
      }
    });
    socket.on("lower_hand", (who) => {
      setRaisedHands((prev) => prev.filter((p) => p.userId !== who.userId));
    });

    socket.connect();

    return () => socket.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId, navigate]);

  function send(kind) {
    const text = chatInput.trim();
    if (!text) return;
    socketRef.current?.emit(kind, { text, lang: user?.spoken_language ?? "en" });
    setChatInput("");
  }

  const myHandRaised = raisedHands.some((p) => p.userId === user?.id);
  function toggleHand() {
    socketRef.current?.emit(myHandRaised ? "lower_hand" : "raise_hand");
  }

  function openPanel() {
    setPanelOpen(true);
    setUnread(0);
  }

  if (error) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-3 bg-ink-950 px-6 text-center">
        <span className="flex h-11 w-11 items-center justify-center rounded-full bg-rose-500/10 text-rose-400">
          <AlertTriangle className="h-5 w-5" aria-hidden="true" />
        </span>
        <p className="text-white">Couldn't join this call</p>
        <p className="max-w-sm text-sm text-ink-400">{error}</p>
        <Button variant="secondary" onClick={() => navigate("/")}>
          Back home
        </Button>
      </main>
    );
  }

  if (!connection) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-3 bg-ink-950">
        <Loader2 className="h-6 w-6 animate-spin text-brand-500" aria-hidden="true" />
        <p className="text-sm text-ink-400">Connecting…</p>
      </main>
    );
  }

  return (
    <LiveKitRoom
      token={connection.token}
      serverUrl={connection.url}
      connect
      audio
      video
      data-lk-theme="default"
      style={{ height: "100vh" }}
      className="relative bg-ink-950"
      onDisconnected={() => navigate("/")}
    >
      <div className="flex items-center justify-between border-b border-white/10 bg-ink-950 px-4 py-3">
        <div className="flex items-center gap-3 min-w-0">
          <Logo tone="inverted" />
          <span className="h-5 w-px bg-white/10" aria-hidden="true" />
          <h1 className="truncate font-medium text-white">{room?.title}</h1>
        </div>
        <Badge status="live">Live</Badge>
      </div>

      <CallLayout />

      <div className="flex items-center justify-center gap-3 border-t border-white/10 bg-ink-950 py-2">
        <ControlBar controls={{ chat: false, screenShare: false, settings: false }} />
        <button
          type="button"
          onClick={toggleHand}
          aria-pressed={myHandRaised}
          className={`inline-flex h-9 w-9 items-center justify-center rounded-full transition-colors ${
            myHandRaised
              ? "bg-accent-500 text-ink-950"
              : "bg-white/10 text-white hover:bg-white/20"
          }`}
          title={myHandRaised ? "Lower hand" : "Raise hand"}
        >
          <Hand className="h-4 w-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={openPanel}
          className="relative inline-flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
          title="Chat"
        >
          <MessageSquare className="h-4 w-4" aria-hidden="true" />
          {unread > 0 && (
            <span className="absolute -right-1 -top-1 flex h-4 min-w-[1rem] items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-semibold text-white">
              {unread}
            </span>
          )}
        </button>
      </div>

      <RoomAudioRenderer />

      {raisedHands.length > 0 && (
        <div className="pointer-events-none absolute left-1/2 top-16 flex -translate-x-1/2 flex-wrap justify-center gap-2 px-4">
          {raisedHands.map((p) => (
            <span
              key={p.userId}
              className="inline-flex items-center gap-1.5 rounded-full bg-accent-500/90 px-3 py-1 text-xs font-medium text-ink-950 shadow-soft"
            >
              <Hand className="h-3 w-3" aria-hidden="true" />
              {p.displayName}
            </span>
          ))}
        </div>
      )}

      {toast && (
        <div className="absolute left-1/2 top-16 -translate-x-1/2 animate-fade-in rounded-full bg-ink-900/95 px-4 py-2 text-sm text-white shadow-popover ring-1 ring-white/10">
          {toast}
        </div>
      )}

      <ChatPanel
        open={panelOpen}
        onClose={() => setPanelOpen(false)}
        messages={messages}
        myUserId={user?.id}
        chatInput={chatInput}
        setChatInput={setChatInput}
        onSend={send}
        readAloud={readAloud}
        setReadAloud={setReadAloud}
      />
    </LiveKitRoom>
  );
}

function CallLayout() {
  // One tile per participant's camera, with a placeholder tile for anyone
  // whose camera is off — not one tile per track (which would also add a
  // tile for each audio-only microphone track).
  const tracks = useTracks([{ source: Track.Source.Camera, withPlaceholder: true }]);
  return (
    <GridLayout tracks={tracks} style={{ height: "calc(100vh - 128px)" }}>
      <ParticipantTile />
    </GridLayout>
  );
}

function ChatPanel({ open, onClose, messages, myUserId, chatInput, setChatInput, onSend, readAloud, setReadAloud }) {
  return (
    <div
      className={`absolute inset-y-0 right-0 z-30 flex w-full max-w-sm flex-col border-l border-white/10 bg-ink-900 shadow-popover transition-transform duration-200 ${
        open ? "translate-x-0" : "translate-x-full"
      }`}
    >
      <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
        <h2 className="font-medium text-white">Chat</h2>
        <button
          type="button"
          onClick={onClose}
          className="inline-flex h-7 w-7 items-center justify-center rounded-full text-ink-400 hover:bg-white/10 hover:text-white"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto px-4 py-3">
        {messages.length === 0 ? (
          <p className="mt-6 text-center text-sm text-ink-500">No messages yet.</p>
        ) : (
          messages.map((msg) => (
            <div key={msg.id} className={`text-sm ${msg.userId === myUserId ? "text-right" : ""}`}>
              <div className="flex items-center gap-1.5 text-xs text-ink-400" style={msg.userId === myUserId ? { justifyContent: "flex-end" } : {}}>
                {msg.kind === "typed_speech" && <Volume2 className="h-3 w-3 text-accent-400" aria-hidden="true" />}
                <span>{msg.displayName}</span>
                <span>·</span>
                <span>{new Date(msg.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
              </div>
              <p
                className={`mt-0.5 inline-block rounded-xl px-3 py-1.5 ${
                  msg.userId === myUserId ? "bg-brand-600 text-white" : "bg-white/10 text-ink-100"
                }`}
              >
                {msg.text}
              </p>
            </div>
          ))
        )}
      </div>

      <div className="border-t border-white/10 px-4 py-3">
        <label className="mb-2 flex items-center justify-between text-xs text-ink-400">
          <span className="flex items-center gap-1.5">
            <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
            Read typed messages aloud
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={readAloud}
            onClick={() => setReadAloud((v) => !v)}
            className={`h-5 w-9 rounded-full transition-colors ${readAloud ? "bg-brand-600" : "bg-white/15"}`}
          >
            <span
              className={`block h-4 w-4 translate-x-0.5 rounded-full bg-white transition-transform ${
                readAloud ? "translate-x-[1.125rem]" : ""
              }`}
            />
          </button>
        </label>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSend("chat_message");
          }}
          className="flex items-end gap-2"
        >
          <textarea
            rows={1}
            value={chatInput}
            onChange={(e) => setChatInput(e.target.value)}
            placeholder="Type a message…"
            className="flex-1 resize-none rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white placeholder:text-ink-500 focus:border-brand-500 focus:outline-none"
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                onSend("chat_message");
              }
            }}
          />
          <button
            type="submit"
            title="Send"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white/10 text-white hover:bg-white/20"
          >
            <Send className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            title="Send & speak — read aloud on everyone else's device"
            onClick={() => onSend("typed_speech")}
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-600 text-white hover:bg-brand-700"
          >
            <Mic className="h-4 w-4" aria-hidden="true" />
          </button>
        </form>
      </div>
    </div>
  );
}
