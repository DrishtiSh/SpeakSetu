import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  ControlBar,
  GridLayout,
  LiveKitRoom,
  ParticipantTile,
  RoomAudioRenderer,
  useConnectionState,
  useTracks,
} from "@livekit/components-react";
import { ConnectionState, Track } from "livekit-client";
import {
  AlertTriangle,
  Loader2,
  MessageSquare,
  Hand,
  X,
  Volume2,
  Send,
  PhoneOff,
  Lock,
  LockOpen,
  Info,
  Users,
  UserCheck,
  UserX,
} from "lucide-react";
import "@livekit/components-styles";

import { apiFetch } from "../lib/api.js";
import { getToken as getAuthToken, getUser } from "../lib/auth.js";
import { connectSocket } from "../lib/socket.js";
import { playChime } from "../lib/chime.js";
import { usePageTitle } from "../lib/usePageTitle.js";
import Logo from "../components/Logo.jsx";
import Button from "../components/ui/Button.jsx";
import Badge from "../components/ui/Badge.jsx";
import CopyLinkButton from "../components/ui/CopyLinkButton.jsx";

function getTabId() {
  let id = sessionStorage.getItem("speaksetu_tab_id");
  if (!id) {
    id = crypto.randomUUID();
    sessionStorage.setItem("speaksetu_tab_id", id);
  }
  return id;
}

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
  const [connectRetryKey, setConnectRetryKey] = useState(0);

  const [panelOpen, setPanelOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const [messages, setMessages] = useState([]);
  const [chatInput, setChatInput] = useState("");
  const [raisedHands, setRaisedHands] = useState([]); // [{ userId, displayName }]
  const [readAloud, setReadAloud] = useState(true);
  const [toast, setToast] = useState(null);
  const [liveMessage, setLiveMessage] = useState("");
  const [requireAdmission, setRequireAdmission] = useState(true);
  const [confirmEndOpen, setConfirmEndOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [participantsOpen, setParticipantsOpen] = useState(false);
  const [participants, setParticipants] = useState([]);
  const [pendingRequests, setPendingRequests] = useState([]); // [{ userId, displayName }]
  const [requestsOpen, setRequestsOpen] = useState(false);

  const isHost = room && user && room.host_id === user.id;
  const shareLink = `${window.location.origin}/rooms/${roomId}/lobby`;
  usePageTitle(room?.title ?? "Call");

  useEffect(() => {
    readAloudRef.current = readAloud;
  }, [readAloud]);

  function announce(text) {
    setLiveMessage(text);
  }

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
      if (msg.userId !== user?.id) {
        announce(`${msg.displayName} says: ${msg.text}`);
      }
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
      if (result.status === "ended") {
        setError("This call has ended.");
        return;
      }
      if (result.status !== "admitted") {
        // Direct link or a refresh landed here before admission — the lobby
        // owns that wait/deny flow, so hand off to it instead of duplicating it.
        navigate(`/rooms/${roomId}/lobby`);
        return;
      }
      Promise.all([
        apiFetch(`/api/rooms/${roomId}`),
        apiFetch(`/api/rooms/${roomId}/token`, { method: "POST", body: JSON.stringify({ tabId: getTabId() }) }),
      ])
        .then(([roomInfo, tokenInfo]) => {
          setRoom(roomInfo);
          setRequireAdmission(roomInfo.require_admission);
          setConnection(tokenInfo);
        })
        .catch((err) => setError(err.message));
    });

    socket.on("message_history", (history) => setMessages(history.map((m) => ({ ...m }))));
    socket.on("hand_state", (hands) => setRaisedHands(hands));
    socket.on("presence", (list) => setParticipants(list));

    socket.on("admission_mode", ({ requireAdmission: value }) => setRequireAdmission(value));
    socket.on("call_ended", () => navigate("/?callEnded=1"));

    socket.on("lobby_request", (req) => {
      setPendingRequests((prev) => (prev.some((p) => p.userId === req.userId) ? prev : [...prev, req]));
      playChime();
      announce(`${req.displayName} wants to join the call`);
    });
    socket.on("lobby_request_cancelled", ({ userId }) => {
      setPendingRequests((prev) => prev.filter((p) => p.userId !== userId));
    });

    socket.on("chat_message", (msg) => receiveMessage(msg, "chat"));
    socket.on("typed_speech", (msg) => receiveMessage(msg, "typed_speech"));

    socket.on("raise_hand", (who) => {
      setRaisedHands((prev) => (prev.some((p) => p.userId === who.userId) ? prev : [...prev, who]));
      if (who.userId !== user?.id) {
        playChime();
        setToast(`${who.displayName} raised their hand`);
        announce(`${who.displayName} raised their hand`);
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

  function endCall() {
    socketRef.current?.emit("end_call");
    setConfirmEndOpen(false);
  }

  function toggleAdmissionMode() {
    const next = !requireAdmission;
    setRequireAdmission(next);
    socketRef.current?.emit("set_admission_mode", { requireAdmission: next });
  }

  function respondToRequest(userId, admit) {
    socketRef.current?.emit(admit ? "admit" : "deny", { userId });
    setPendingRequests((prev) => prev.filter((p) => p.userId !== userId));
  }

  function openPanel() {
    setPanelOpen(true);
    setUnread(0);
  }

  function retryConnection() {
    setError(null);
    setConnection(null);
    setConnectRetryKey((k) => k + 1);
    socketRef.current?.emit("join_room", { roomId });
  }

  if (error) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-3 bg-ink-950 px-6 text-center">
        <span className="flex h-11 w-11 items-center justify-center rounded-full bg-rose-500/10 text-rose-400">
          <AlertTriangle className="h-5 w-5" aria-hidden="true" />
        </span>
        <p className="text-white">Couldn't join this call</p>
        <p className="max-w-sm text-sm text-ink-400">{error}</p>
        <div className="flex gap-3">
          <Button variant="secondary" onClick={() => navigate("/")}>
            Back home
          </Button>
          <Button variant="primary" onClick={retryConnection}>
            Try again
          </Button>
        </div>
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
      key={connectRetryKey}
      token={connection.token}
      serverUrl={connection.url}
      connect
      audio
      video
      data-lk-theme="default"
      style={{ height: "100vh" }}
      className="relative bg-ink-950"
      onDisconnected={() => navigate("/")}
      onError={(err) => setError(err.message || "Couldn't connect to the call.")}
    >
      <div aria-live="polite" className="sr-only">
        {liveMessage}
      </div>

      <ConnectionWatchdog onStuck={() => setError("This is taking longer than usual. Check your connection and try again.")} />

      <div className="flex items-center justify-between border-b border-white/10 bg-ink-950 px-4 py-3">
        <div className="flex items-center gap-3 min-w-0">
          <Logo tone="inverted" />
          <span className="h-5 w-px bg-white/10" aria-hidden="true" />
          <h1 className="truncate font-medium text-white">{room?.title}</h1>
        </div>
        <div className="flex items-center gap-2">
          {isHost && (
            <button
              type="button"
              onClick={toggleAdmissionMode}
              title={requireAdmission ? "Guests wait for you to let them in" : "Anyone with the link joins instantly"}
              className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 text-xs font-medium text-white hover:bg-white/20"
            >
              {requireAdmission ? (
                <Lock className="h-3 w-3" aria-hidden="true" />
              ) : (
                <LockOpen className="h-3 w-3" aria-hidden="true" />
              )}
              {requireAdmission ? "Admission required" : "Open to anyone"}
            </button>
          )}
          <Badge status="live">Live</Badge>
        </div>
      </div>

      <CallLayout />

      <div className="flex flex-wrap items-center justify-center gap-3 border-t border-white/10 bg-ink-950 py-2">
        <ControlBar controls={{ chat: false, screenShare: false, settings: false }} />
        <button
          type="button"
          onClick={toggleHand}
          aria-pressed={myHandRaised}
          aria-label={myHandRaised ? "Lower hand" : "Raise hand"}
          className={`inline-flex h-9 w-9 items-center justify-center rounded-full transition-colors ${
            myHandRaised ? "bg-accent-500 text-ink-950" : "bg-white/10 text-white hover:bg-white/20"
          }`}
          title={myHandRaised ? "Lower hand" : "Raise hand"}
        >
          <Hand className="h-4 w-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={openPanel}
          aria-label="Open chat"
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
        <button
          type="button"
          onClick={() => setParticipantsOpen((v) => !v)}
          aria-label={`Participants (${participants.length})`}
          className="relative inline-flex h-9 items-center gap-1.5 rounded-full bg-white/10 px-3 text-sm font-medium text-white hover:bg-white/20"
        >
          <Users className="h-4 w-4" aria-hidden="true" />
          {participants.length}
        </button>
        {isHost && (
          <button
            type="button"
            onClick={() => setRequestsOpen((v) => !v)}
            aria-label={`Waiting to join (${pendingRequests.length})`}
            className="relative inline-flex h-9 items-center gap-1.5 rounded-full bg-white/10 px-3 text-sm font-medium text-white hover:bg-white/20"
          >
            <UserCheck className="h-4 w-4" aria-hidden="true" />
            Waiting
            {pendingRequests.length > 0 && (
              <span className="flex h-4 min-w-[1rem] items-center justify-center rounded-full bg-accent-500 px-1 text-[10px] font-semibold text-ink-950">
                {pendingRequests.length}
              </span>
            )}
          </button>
        )}
        <button
          type="button"
          onClick={() => setDetailsOpen((v) => !v)}
          aria-label="Call details"
          className="inline-flex h-9 items-center gap-1.5 rounded-full bg-white/10 px-3 text-sm font-medium text-white hover:bg-white/20"
        >
          <Info className="h-4 w-4" aria-hidden="true" />
          Call details
        </button>
        {isHost && (
          <button
            type="button"
            onClick={() => setConfirmEndOpen(true)}
            className="inline-flex h-9 items-center gap-1.5 rounded-full bg-rose-600 px-4 text-sm font-medium text-white hover:bg-rose-500"
          >
            <PhoneOff className="h-4 w-4" aria-hidden="true" />
            End call
          </button>
        )}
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

      {detailsOpen && (
        <FloatingPanel title="Call details" onClose={() => setDetailsOpen(false)} labelledBy="call-details-title">
          <p className="mt-1 truncate text-sm text-ink-400">{room?.title}</p>
          <div className="mt-3 flex items-center gap-2 rounded-lg border border-white/10 bg-white/5 px-3 py-2">
            <span className="flex-1 truncate text-sm text-ink-100">{shareLink}</span>
            <CopyLinkButton link={shareLink} className="shrink-0 text-ink-300 hover:text-white" iconClassName="h-4 w-4" />
          </div>
        </FloatingPanel>
      )}

      {participantsOpen && (
        <FloatingPanel title={`Participants (${participants.length})`} onClose={() => setParticipantsOpen(false)}>
          {participants.length === 0 ? (
            <p className="mt-2 text-sm text-ink-400">No one else is here yet.</p>
          ) : (
            <ul className="mt-2 space-y-2">
              {participants.map((p) => (
                <li key={p.userId} className="flex items-center justify-between text-sm text-ink-100">
                  <span className="truncate">{p.displayName}</span>
                  {p.role === "host" && (
                    <span className="shrink-0 rounded-full bg-white/10 px-2 py-0.5 text-xs text-ink-300">Host</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </FloatingPanel>
      )}

      {isHost && requestsOpen && (
        <FloatingPanel title="Waiting to join" onClose={() => setRequestsOpen(false)}>
          {pendingRequests.length === 0 ? (
            <p className="mt-2 text-sm text-ink-400">No one is waiting right now.</p>
          ) : (
            <ul className="mt-2 space-y-2">
              {pendingRequests.map((p) => (
                <li key={p.userId} className="flex items-center justify-between gap-2 text-sm text-ink-100">
                  <span className="truncate">{p.displayName}</span>
                  <span className="flex shrink-0 gap-1.5">
                    <button
                      type="button"
                      onClick={() => respondToRequest(p.userId, true)}
                      aria-label={`Admit ${p.displayName}`}
                      title="Admit"
                      className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-brand-600 text-white hover:bg-brand-700"
                    >
                      <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => respondToRequest(p.userId, false)}
                      aria-label={`Deny ${p.displayName}`}
                      title="Deny"
                      className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-white/10 text-ink-300 hover:bg-rose-500/20 hover:text-rose-400"
                    >
                      <UserX className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </FloatingPanel>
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

      {confirmEndOpen && (
        <Modal onClose={() => setConfirmEndOpen(false)} labelledBy="end-call-title">
          <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-rose-500/10 text-rose-400">
            <PhoneOff className="h-5 w-5" aria-hidden="true" />
          </span>
          <p id="end-call-title" className="mt-4 font-medium text-white">
            End the call for everyone?
          </p>
          <p className="mt-1 text-sm text-ink-400">Everyone still on the call will be disconnected.</p>
          <div className="mt-5 flex gap-3">
            <Button variant="secondary" className="flex-1" onClick={() => setConfirmEndOpen(false)}>
              Cancel
            </Button>
            <Button variant="danger" className="flex-1" onClick={endCall}>
              End call
            </Button>
          </div>
        </Modal>
      )}
    </LiveKitRoom>
  );
}

// Watches LiveKit's own connection state; if it's stuck mid-connect for too
// long (bad server URL, firewall, LiveKit down), surfaces that instead of
// leaving the page looking frozen forever.
function ConnectionWatchdog({ onStuck, timeoutMs = 15000 }) {
  const state = useConnectionState();
  useEffect(() => {
    if (state === ConnectionState.Connected) return undefined;
    const timer = setTimeout(onStuck, timeoutMs);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);
  return null;
}

// Escape-to-close + a basic focus trap for anything that blocks the rest of
// the page (a true modal dialog), as opposed to FloatingPanel's popovers
// which don't block interaction with the call behind them.
function useDialogA11y(onClose) {
  const ref = useRef(null);
  useEffect(() => {
    const node = ref.current;
    node?.focus();

    function onKeyDown(e) {
      if (e.key === "Escape") {
        onClose();
        return;
      }
      if (e.key !== "Tab" || !node) return;
      const focusable = node.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return ref;
}

function Modal({ onClose, labelledBy, children }) {
  const ref = useDialogA11y(onClose);
  return (
    <div className="absolute inset-0 z-40 flex items-center justify-center bg-ink-950/70 px-6" onClick={onClose}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        tabIndex={-1}
        className="w-full max-w-sm rounded-2xl bg-ink-900 p-6 text-center shadow-popover ring-1 ring-white/10 outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  );
}

function FloatingPanel({ title, onClose, labelledBy, children }) {
  const titleId = labelledBy ?? `panel-title-${title.replace(/\s+/g, "-").toLowerCase()}`;
  useEffect(() => {
    function onKeyDown(e) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <div
      role="region"
      aria-labelledby={titleId}
      className="absolute bottom-20 left-1/2 z-30 w-full max-w-sm -translate-x-1/2 rounded-2xl bg-ink-900 p-5 shadow-popover ring-1 ring-white/10 animate-fade-in"
    >
      <div className="flex items-center justify-between">
        <h2 id={titleId} className="font-medium text-white">
          {title}
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label={`Close ${title}`}
          className="inline-flex h-7 w-7 items-center justify-center rounded-full text-ink-400 hover:bg-white/10 hover:text-white"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      {children}
    </div>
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
  const panelRef = useRef(null);
  const scrollRef = useRef(null);

  useEffect(() => {
    if (panelRef.current) panelRef.current.inert = !open;
  }, [open]);

  useEffect(() => {
    if (open && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, open]);

  useEffect(() => {
    function onKeyDown(e) {
      if (open && e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  return (
    <div
      ref={panelRef}
      role="complementary"
      aria-label="Chat"
      aria-hidden={!open}
      className={`absolute inset-y-0 right-0 z-30 flex w-full max-w-sm flex-col border-l border-white/10 bg-ink-900 shadow-popover transition-transform duration-200 ${
        open ? "translate-x-0" : "translate-x-full"
      }`}
    >
      <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
        <h2 className="font-medium text-white">Chat</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close chat"
          className="inline-flex h-7 w-7 items-center justify-center rounded-full text-ink-400 hover:bg-white/10 hover:text-white"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <div ref={scrollRef} className="flex-1 space-y-3 overflow-y-auto px-4 py-3">
        {messages.length === 0 ? (
          <p className="mt-6 text-center text-sm text-ink-400">No messages yet.</p>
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
          <label htmlFor="chat-input" className="sr-only">
            Type a message
          </label>
          <textarea
            id="chat-input"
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
            aria-label="Send message"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white/10 text-white hover:bg-white/20"
          >
            <Send className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            title="Send and read aloud to everyone"
            aria-label="Send and read aloud to everyone"
            onClick={() => onSend("typed_speech")}
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-600 text-white hover:bg-brand-700"
          >
            <Volume2 className="h-4 w-4" aria-hidden="true" />
          </button>
        </form>
      </div>
    </div>
  );
}
