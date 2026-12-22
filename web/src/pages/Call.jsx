import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  ControlBar,
  GridLayout,
  FocusLayout,
  FocusLayoutContainer,
  CarouselLayout,
  LayoutContextProvider,
  LiveKitRoom,
  ParticipantTile,
  RoomAudioRenderer,
  ConnectionQualityIndicator,
  PreJoin,
  useConnectionState,
  useLocalParticipant,
  useTracks,
} from "@livekit/components-react";
import { ConnectionState, ParticipantKind, Track } from "livekit-client";
import { BackgroundBlur, supportsBackgroundProcessors } from "@livekit/track-processors";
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
  MicOff,
  Smile,
  Sparkles,
  LayoutGrid,
  Rows3,
  PinOff,
  WifiOff,
  Crown,
  ShieldCheck,
  ShieldOff,
  UserMinus,
  UserCog,
  Clock,
  Keyboard,
  MoreHorizontal,
  Captions,
  CaptionsOff,
} from "lucide-react";
import "@livekit/components-styles";

import { apiFetch } from "../lib/api.js";
import { getToken as getAuthToken, getUser } from "../lib/auth.js";
import { connectSocket } from "../lib/socket.js";
import { playChime } from "../lib/chime.js";
import { usePageTitle } from "../lib/usePageTitle.js";
import { loadPreflight, savePreflight } from "../lib/preflight.js";
import { displayCaptionText } from "../lib/transliterate.js";
import Logo from "../components/Logo.jsx";
import Button from "../components/ui/Button.jsx";
import Badge from "../components/ui/Badge.jsx";
import CopyLinkButton from "../components/ui/CopyLinkButton.jsx";
import Modal from "../components/ui/Modal.jsx";
import ThemeToggle from "../components/ThemeToggle.jsx";

const REACTION_EMOJIS = ["👍", "❤️", "😂", "😮", "👏", "🎉"];
const CAPTION_TEXT_SIZE_CLASSES = { sm: "text-base", md: "text-lg", lg: "text-2xl" };

function getTabId() {
  let id = sessionStorage.getItem("speaksetu_tab_id");
  if (!id) {
    id = crypto.randomUUID();
    sessionStorage.setItem("speaksetu_tab_id", id);
  }
  return id;
}

function hasVoiceForLang(bcp47Prefix) {
  if (!("speechSynthesis" in window)) return false;
  return window.speechSynthesis.getVoices().some((v) => v.lang.toLowerCase().startsWith(bcp47Prefix));
}

export default function Call() {
  const { roomId } = useParams();
  const navigate = useNavigate();
  const user = getUser();
  const socketRef = useRef(null);
  const readAloudRef = useRef(true);
  const participantsRef = useRef([]); // kept in sync below, for the caption handler's stale closure
  const captionsOnRef = useRef(true);
  const captionScriptRef = useRef("devanagari"); // kept in sync below, for the caption handler's stale closure

  const [room, setRoom] = useState(null);
  const [connection, setConnection] = useState(null); // { token, url }
  // The lobby's live camera/mic preview already saved these choices — read
  // them back so the call connects straight in with no second preview screen.
  // Falls back to null (and PreJoinScreen below) if someone lands here
  // without going through the lobby first.
  const [preflight, setPreflight] = useState(() => loadPreflight()); // { videoEnabled, audioEnabled, videoDeviceId, audioDeviceId }
  const [error, setError] = useState(null);
  const [connectRetryKey, setConnectRetryKey] = useState(0);

  // One slot for every popover that shares the bottom-center spot (or, for
  // chat, the side drawer) — opening any of them closes whichever else was
  // open, so they can never stack and a single Escape only ever closes one.
  // null | "chat" | "details" | "participants" | "requests" | "reactions" | "shortcuts"
  const [activePanel, setActivePanel] = useState(null);
  const [unread, setUnread] = useState(0);
  const [messages, setMessages] = useState([]);
  const [chatInput, setChatInput] = useState("");
  const [raisedHands, setRaisedHands] = useState([]); // [{ userId, displayName }]
  const [readAloud, setReadAloud] = useState(true);
  const [toast, setToast] = useState(null); // { text, persistent } | null
  const toastTokenRef = useRef(0);
  const [liveMessage, setLiveMessage] = useState("");
  const [requireAdmission, setRequireAdmission] = useState(true);
  const [saveTranscript, setSaveTranscript] = useState(true);
  const joinNoticeShownRef = useRef(false); // the save-transcript toast fires once per join, not on every reconnect
  const [confirmEndOpen, setConfirmEndOpen] = useState(false);
  const [participants, setParticipants] = useState([]);
  const [pendingRequests, setPendingRequests] = useState([]); // [{ userId, displayName }]
  const [removedParticipants, setRemovedParticipants] = useState([]); // [{ userId, displayName }]
  const [viewMode, setViewMode] = useState("grid"); // "grid" | "speaker"
  const [pinnedIdentity, setPinnedIdentity] = useState(null);
  const [floatingReactions, setFloatingReactions] = useState([]);
  const [captions, setCaptions] = useState({}); // speakerId -> { text, isFinal, lang }
  const captionTimersRef = useRef({}); // speakerId -> timeout id, clears a stale caption
  // Seeded from the Account page's saved caption_settings (fetched below),
  // then freely toggled/resized for just this call via the CC button.
  const [captionsOn, setCaptionsOn] = useState(true);
  const [captionTextSize, setCaptionTextSize] = useState("md"); // "sm" | "md" | "lg"
  const [captionScript, setCaptionScript] = useState("devanagari"); // "devanagari" | "latin" — how I read Hindi/Hinglish captions
  const [captionHighContrast, setCaptionHighContrast] = useState(false);
  const [captionPosition, setCaptionPosition] = useState("bottom"); // "bottom" | "top"
  // What *I* speak on this call — seeded from the account default, changeable
  // just for this call from the caption-settings panel. Sent to the server
  // (set_language) so captions/agent.py picks the right STT engine for me.
  const [speakingLanguage, setSpeakingLanguage] = useState("en");

  const isHost = room && user && room.host_id === user.id;
  const me = participants.find((p) => p.userId === user?.id);
  const isCohost = me?.role === "cohost";
  const canManage = isHost || isCohost;
  const shareLink = `${window.location.origin}/rooms/${roomId}/lobby`;
  usePageTitle(room?.title ?? "Call");

  useEffect(() => {
    readAloudRef.current = readAloud;
  }, [readAloud]);

  useEffect(() => {
    // Chrome returns an empty voice list on the very first call until the
    // "voiceschanged" event fires once — calling it here, well before any
    // typed-speech message could arrive, avoids hasVoiceForLang wrongly
    // reporting no Hindi voice just because nothing had primed the list yet.
    if ("speechSynthesis" in window) window.speechSynthesis.getVoices();
  }, []);

  useEffect(() => {
    participantsRef.current = participants;
  }, [participants]);

  useEffect(() => {
    captionsOnRef.current = captionsOn;
  }, [captionsOn]);

  useEffect(() => {
    captionScriptRef.current = captionScript;
  }, [captionScript]);

  useEffect(() => {
    apiFetch("/api/account")
      .then((data) => {
        if (data.caption_settings?.enabled === false) setCaptionsOn(false);
        if (data.caption_settings?.textSize) setCaptionTextSize(data.caption_settings.textSize);
        if (data.caption_settings?.script) setCaptionScript(data.caption_settings.script);
        if (data.caption_settings?.highContrast) setCaptionHighContrast(true);
        if (data.caption_settings?.position) setCaptionPosition(data.caption_settings.position);
        if (data.spoken_language) setSpeakingLanguage(data.spoken_language);
      })
      .catch(() => {}); // defaults (on, "md", devanagari, "en") are a fine fallback if this fails
  }, []);

  // Tells captions/agent.py (via set_language) what I'm speaking, once we're
  // actually admitted (connection becomes non-null) and again whenever I
  // change it from the caption-settings panel. Whichever of the admission
  // or the account fetch above finishes first, the other firing afterward
  // re-sends this with the now-current value — see set_language's handler
  // in sockets/index.js for why a stale value here just gets corrected on
  // the speaker's very next caption segment, not stuck for the whole call.
  // Script isn't sent here: it's a per-viewer rendering choice applied
  // locally (displayCaptionText below), never something the speaker's own
  // STT engine needs to know.
  useEffect(() => {
    if (!connection) return;
    socketRef.current?.emit("set_language", { language: speakingLanguage });
  }, [connection, speakingLanguage]);

  function announce(text) {
    setLiveMessage(text);
  }

  // Defined at component scope (not inside the socket effect below) so it
  // can also be called directly from JSX, e.g. MutedTalkingWarning's onWarn.
  // toastTokenRef guards against a stale auto-hide timer from an EARLIER,
  // already-replaced toast clearing a later one that's still showing (most
  // important for a persist: true toast, which must never be auto-cleared
  // by some short toast's leftover 4s timer firing after it).
  function flashToast(text, { persist = false } = {}) {
    const token = ++toastTokenRef.current;
    setToast({ text, persistent: persist });
    announce(text);
    if (!persist) {
      setTimeout(() => {
        if (toastTokenRef.current === token) setToast(null);
      }, 4000);
    }
  }

  useEffect(() => {
    const token = getAuthToken();
    if (!token) {
      navigate(`/?next=/rooms/${roomId}/lobby`);
      return;
    }

    function receiveMessage(msg, kind) {
      setMessages((prev) => [...prev, { ...msg, kind }]);
      setActivePanel((panel) => {
        if (panel !== "chat") setUnread((n) => n + 1);
        return panel;
      });
      if (msg.userId !== user?.id) {
        announce(`${msg.displayName} says: ${msg.text}`);
      }
      if (kind === "typed_speech" && readAloudRef.current && msg.userId !== user?.id && "speechSynthesis" in window) {
        const utterance = new SpeechSynthesisUtterance(msg.text);
        // Falls back to an English voice if the device has no Hindi voice
        // installed, rather than silently saying nothing: most browsers
        // either stay mute or pick an unrelated voice for a lang tag with
        // no matching installed voice.
        const wantsHindi = msg.lang === "hi" || msg.lang === "hinglish";
        utterance.lang = wantsHindi && hasVoiceForLang("hi") ? "hi-IN" : "en-US";
        window.speechSynthesis.speak(utterance);
      }
    }

    const socket = connectSocket(token);
    socketRef.current = socket;

    // True once we've either gotten a media token or already shown some
    // other error/navigated away — guards the connect-timeout below so it
    // doesn't fire after the page has already moved past "connecting".
    let settled = false;

    // The page can otherwise sit on "Connecting…" forever if the socket
    // connects but the server never responds (or never connects at all
    // without erroring) — show a retryable error if nothing's arrived
    // within a few seconds of opening the page.
    const connectTimeout = setTimeout(() => {
      if (!settled) {
        setError({
          reason: "generic",
          detail: "This is taking longer than usual. Check your connection and try again.",
        });
      }
    }, 10_000);

    socket.on("connect_error", () => {
      if (!settled) setError({ reason: "generic", detail: "Couldn't connect. Check your connection and try again." });
    });

    // Re-joins on every connect, including Socket.IO's own reconnects after a
    // dropped connection — join_room is idempotent server-side.
    socket.on("connect", () => socket.emit("join_room", { roomId }));

    socket.on("join_result", (result) => {
      if (result.status === "ended") {
        settled = true;
        setError({ reason: "ended" });
        return;
      }
      if (result.status === "cancelled") {
        settled = true;
        setError({ reason: "cancelled" });
        return;
      }
      if (result.status !== "admitted") {
        // Direct link or a refresh landed here before admission — the lobby
        // owns that wait/deny flow, so hand off to it instead of duplicating it.
        settled = true;
        navigate(`/rooms/${roomId}/lobby`);
        return;
      }
      Promise.all([
        apiFetch(`/api/rooms/${roomId}`),
        apiFetch(`/api/rooms/${roomId}/token`, { method: "POST", body: JSON.stringify({ tabId: getTabId() }) }),
      ])
        .then(([roomInfo, tokenInfo]) => {
          settled = true;
          setRoom(roomInfo);
          setRequireAdmission(roomInfo.require_admission);
          setSaveTranscript(roomInfo.save_transcript);
          setConnection(tokenInfo);
          if (!joinNoticeShownRef.current) {
            joinNoticeShownRef.current = true;
            // Long enough (~25 words) that a flat few-second auto-hide
            // doesn't give everyone time to read it (WCAG 2.2.1) --
            // persists with a close button instead of a timer.
            flashToast(
              roomInfo.save_transcript
                ? "Captions are auto-generated and may contain errors. Captions and chat are saved — everyone in this call can view the transcript afterward."
                : "Captions are auto-generated and may contain errors. Nothing from this call is being saved.",
              { persist: true }
            );
          }
        })
        .catch((err) => {
          settled = true;
          setError({ reason: "generic", detail: err.message });
        });
    });

    socket.on("message_history", (history) => setMessages(history.map((m) => ({ ...m }))));
    socket.on("hand_state", (hands) => setRaisedHands(hands));
    socket.on("presence", (list) => setParticipants(list));

    socket.on("admission_mode", ({ requireAdmission: value }) => setRequireAdmission(value));
    socket.on("save_transcript_mode", ({ saveTranscript: value }) => setSaveTranscript(value));
    socket.on("call_ended", () => navigate("/?callEnded=1"));
    socket.on("removed_from_call", () => setError({ reason: "removed" }));
    socket.on("participant_muted", ({ userId: targetId, actorName }) => {
      if (targetId === user?.id) flashToast(`${actorName} muted you`);
    });
    socket.on("role_changed", ({ isCohost: granted }) => {
      flashToast(granted ? "You're now a co-host" : "Your co-host access was removed");
    });
    socket.on("reaction", (r) => {
      const id = `${Date.now()}-${Math.random()}`;
      setFloatingReactions((prev) => [...prev, { id, emoji: r.emoji }]);
      setTimeout(() => setFloatingReactions((prev) => prev.filter((x) => x.id !== id)), 1800);
    });

    socket.on("caption", (c) => {
      setCaptions((prev) => ({ ...prev, [c.speakerId]: { text: c.text, isFinal: c.isFinal, lang: c.lang } }));

      // Screen readers get only finished lines, once, via the existing
      // hidden live region — the visible caption box itself isn't a live
      // region (drafts rewriting it every couple of seconds would otherwise
      // flood a screen reader with half-finished sentences).
      if (c.isFinal && captionsOnRef.current) {
        const name = participantsRef.current.find((p) => p.userId === c.speakerId)?.displayName ?? "Someone";
        announce(`${name}: ${displayCaptionText(c.text, c.lang, captionScriptRef.current)}`);
      }

      // Clears this speaker's line a few seconds after their last update —
      // a draft that's superseded by a newer one just has its timer reset,
      // so the bar only empties once someone's actually stopped "talking."
      clearTimeout(captionTimersRef.current[c.speakerId]);
      captionTimersRef.current[c.speakerId] = setTimeout(() => {
        setCaptions((prev) => {
          const next = { ...prev };
          delete next[c.speakerId];
          return next;
        });
      }, 5000);
    });

    socket.on("lobby_request", (req) => {
      setPendingRequests((prev) => (prev.some((p) => p.userId === req.userId) ? prev : [...prev, req]));
      playChime();
      announce(`${req.displayName} wants to join the call`);
    });
    socket.on("lobby_request_cancelled", ({ userId }) => {
      setPendingRequests((prev) => prev.filter((p) => p.userId !== userId));
    });
    socket.on("removed_list", (list) => setRemovedParticipants(list));

    socket.on("chat_message", (msg) => receiveMessage(msg, "chat"));
    socket.on("typed_speech", (msg) => receiveMessage(msg, "typed_speech"));

    socket.on("raise_hand", (who) => {
      setRaisedHands((prev) => (prev.some((p) => p.userId === who.userId) ? prev : [...prev, who]));
      if (who.userId !== user?.id) {
        playChime();
        flashToast(`${who.displayName} raised their hand`);
      }
    });
    socket.on("lower_hand", (who) => {
      setRaisedHands((prev) => prev.filter((p) => p.userId !== who.userId));
    });

    socket.connect();

    return () => {
      clearTimeout(connectTimeout);
      socket.disconnect();
      Object.values(captionTimersRef.current).forEach(clearTimeout);
    };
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

  function toggleSaveTranscript() {
    const next = !saveTranscript;
    setSaveTranscript(next);
    socketRef.current?.emit("set_save_transcript", { saveTranscript: next });
    flashToast(
      next
        ? "Now saving this call's captions and transcript."
        : "No longer saving this call's captions and transcript."
    );
  }

  function respondToRequest(userId, admit) {
    socketRef.current?.emit(admit ? "admit" : "deny", { userId });
    setPendingRequests((prev) => prev.filter((p) => p.userId !== userId));
  }

  function muteParticipant(userId) {
    socketRef.current?.emit("mute_participant", { userId });
  }

  function removeParticipant(userId, displayName) {
    if (window.confirm(`Remove ${displayName} from the call?`)) {
      socketRef.current?.emit("remove_participant", { userId });
    }
  }

  function clearRemoval(userId) {
    socketRef.current?.emit("clear_removal", { userId });
  }

  function setCohost(userId, grant) {
    socketRef.current?.emit(grant ? "make_cohost" : "revoke_cohost", { userId });
  }

  function lowerAllHands() {
    socketRef.current?.emit("lower_all_hands");
  }

  function sendReaction(emoji) {
    socketRef.current?.emit("reaction", { emoji });
    setActivePanel(null);
  }

  function openPanel() {
    setActivePanel("chat");
    setUnread(0);
  }

  function togglePanel(name) {
    setActivePanel((current) => (current === name ? null : name));
  }

  function retryConnection() {
    setError(null);
    setConnection(null);
    setConnectRetryKey((k) => k + 1);
    socketRef.current?.emit("join_room", { roomId });
  }

  function onTileClick(identity) {
    setPinnedIdentity(identity);
    setViewMode("speaker");
  }

  if (error) {
    const errorTitle =
      error.reason === "removed"
        ? "You were removed from this call"
        : error.reason === "ended"
        ? "This call has ended"
        : error.reason === "cancelled"
        ? "This call was cancelled"
        : "Couldn't join this call";
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-3 bg-ink-950 px-6 text-center">
        <span className="flex h-11 w-11 items-center justify-center rounded-full bg-rose-500/10 text-rose-400">
          <AlertTriangle className="h-5 w-5" aria-hidden="true" />
        </span>
        <p className="text-white">{errorTitle}</p>
        {error.detail && <p className="max-w-sm text-sm text-ink-400">{error.detail}</p>}
        <div className="flex gap-3">
          <Button variant="secondary" onClick={() => navigate("/")}>
            Back home
          </Button>
          {error.reason === "generic" && (
            <Button variant="primary" onClick={retryConnection}>
              Try again
            </Button>
          )}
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

  if (!preflight) {
    return (
      <PreJoinScreen
        room={room}
        user={user}
        onSubmit={(choices) => {
          savePreflight(choices);
          setPreflight(choices);
        }}
        onCancel={() => navigate("/")}
      />
    );
  }

  return (
    <LiveKitRoom
      key={connectRetryKey}
      token={connection.token}
      serverUrl={connection.url}
      connect
      audio={preflight.audioEnabled}
      video={preflight.videoEnabled}
      options={{
        videoCaptureDefaults: preflight.videoDeviceId ? { deviceId: preflight.videoDeviceId } : undefined,
        audioCaptureDefaults: {
          deviceId: preflight.audioDeviceId || undefined,
          noiseSuppression: true,
          echoCancellation: true,
          autoGainControl: true,
        },
      }}
      data-lk-theme="default"
      style={{ height: "100dvh" }}
      className="relative flex flex-col bg-ink-950"
      onDisconnected={() => navigate("/")}
      onError={(err) => setError({ reason: "generic", detail: err.message })}
    >
      <LayoutContextProvider>
      <div aria-live="polite" className="sr-only">
        {liveMessage}
      </div>

      <ConnectionWatchdog
        onStuck={() =>
          setError({ reason: "generic", detail: "This is taking longer than usual. Check your connection and try again." })
        }
      />
      <MediaJoinedReporter socketRef={socketRef} />
      <ReconnectingBanner />
      <KeyboardShortcuts onToggleHand={toggleHand} onOpenChat={openPanel} onToggleShortcuts={() => togglePanel("shortcuts")} />
      <MutedTalkingWarning onWarn={() => flashToast("You're talking, but you're muted")} audioDeviceId={preflight.audioDeviceId} />

      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-ink-950 px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <Logo tone="inverted" />
          <span className="h-5 w-px bg-white/10" aria-hidden="true" />
          <h1 className="truncate font-medium text-white">{room?.title}</h1>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs text-ink-400">
            <Clock className="h-3 w-3" aria-hidden="true" />
            <CallTimer />
          </span>
          <MyConnectionQuality />
          {viewMode === "speaker" && pinnedIdentity && (
            <button
              type="button"
              onClick={() => setPinnedIdentity(null)}
              className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2.5 py-1 text-xs font-medium text-white hover:bg-white/20"
            >
              <PinOff className="h-3 w-3" aria-hidden="true" />
              Unpin
            </button>
          )}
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
              {requireAdmission ? "Lobby on" : "Lobby off"}
            </button>
          )}
          {isHost && (
            <button
              type="button"
              onClick={toggleSaveTranscript}
              title={
                saveTranscript
                  ? "Captions and a transcript are being saved"
                  : "Captions are live only — nothing is being saved"
              }
              className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 text-xs font-medium text-white hover:bg-white/20"
            >
              {saveTranscript ? (
                <ShieldCheck className="h-3 w-3" aria-hidden="true" />
              ) : (
                <ShieldOff className="h-3 w-3" aria-hidden="true" />
              )}
              {saveTranscript ? "Saving" : "Not saving"}
            </button>
          )}
          <Badge status="live">Live</Badge>
        </div>
      </div>

      <div className="relative min-h-0 flex-1">
        <CallLayout viewMode={viewMode} pinnedIdentity={pinnedIdentity} onTileClick={onTileClick} />

        {/* Not a live region: drafts rewrite this every ~2s, which would flood
            a screen reader. Finished lines are announced once each via the
            hidden live region above (liveMessage) instead.
            Positioned inside the video area (this wrapper is `relative`), not
            the whole page: the control bar below wraps onto a second row on
            many screens, and a fixed offset from the page bottom put captions
            right on top of it. */}
        {captionsOn && Object.keys(captions).length > 0 && (
          <div
            className={`pointer-events-none absolute inset-x-0 z-20 flex flex-col items-center gap-1 px-4 ${
              captionPosition === "top" ? "top-4" : "bottom-4"
            }`}
          >
            {Object.entries(captions).map(([speakerId, c]) => {
              const name = participants.find((p) => p.userId === speakerId)?.displayName ?? "Someone";
              return (
                <div
                  key={speakerId}
                  // A fixed max-height in em (relative to this element's own
                  // text-size class) plus a bottom-anchored flex column: as the
                  // paragraph grows past ~3 lines, the overflow is clipped from
                  // the top, so the newest words stay visible and older text
                  // scrolls off instead of the whole sentence being truncated.
                  className={`flex max-h-[4.5em] w-full max-w-3xl flex-col justify-end overflow-hidden rounded-xl px-4 py-2 shadow-soft ${CAPTION_TEXT_SIZE_CLASSES[captionTextSize]} ${
                    captionHighContrast ? "border-2 border-yellow-300 bg-black" : "bg-black/85"
                  }`}
                >
                  <p
                    className={`leading-snug ${c.isFinal ? "" : "italic"} ${
                      captionHighContrast ? "font-bold text-yellow-300" : "text-white"
                    }`}
                  >
                    <span className="font-medium">{name}:</span> {displayCaptionText(c.text, c.lang, captionScript)}
                  </p>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="flex shrink-0 flex-wrap items-center justify-center gap-3 border-t border-white/10 bg-ink-950 py-2">
        {/* LiveKit's own "Leave" text color (#f91f31) fails WCAG AA contrast
            against this dark control bar (4.18:1, needs 4.5:1) -- a lighter
            red clears it without losing the "destructive action" color cue. */}
        <style>{`.lk-disconnect-button { color: #ff5252; }`}</style>
        <ControlBar controls={{ chat: false, screenShare: true, settings: true }} />
        <ControlBarDeviceMenuLabels />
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
          onClick={() => setCaptionsOn((v) => !v)}
          aria-pressed={captionsOn}
          aria-label={captionsOn ? "Turn off captions" : "Turn on captions"}
          title={captionsOn ? "Captions on" : "Captions off"}
          className={`inline-flex h-9 w-9 items-center justify-center rounded-full transition-colors ${
            captionsOn ? "bg-white/10 text-white hover:bg-white/20" : "bg-white/5 text-ink-400 hover:bg-white/10"
          }`}
        >
          {captionsOn ? <Captions className="h-4 w-4" aria-hidden="true" /> : <CaptionsOff className="h-4 w-4" aria-hidden="true" />}
        </button>

        {/* Everything below is secondary — on narrow screens it collapses
            into the "More" button so the primary row (mic/camera/hand/chat/
            leave, from ControlBar plus the two buttons above) never wraps. */}
        <button
          type="button"
          onClick={() => setViewMode((v) => (v === "grid" ? "speaker" : "grid"))}
          aria-pressed={viewMode === "speaker"}
          aria-label={viewMode === "grid" ? "Switch to speaker view" : "Switch to grid view"}
          title={viewMode === "grid" ? "Speaker view" : "Grid view"}
          className="hidden h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20 sm:inline-flex"
        >
          {viewMode === "grid" ? <Rows3 className="h-4 w-4" aria-hidden="true" /> : <LayoutGrid className="h-4 w-4" aria-hidden="true" />}
        </button>
        <span className="hidden sm:inline-flex">
          <BackgroundBlurToggle />
        </span>
        <div className="relative hidden sm:block">
          <button
            type="button"
            onClick={() => togglePanel("reactions")}
            aria-label="Send a reaction"
            aria-expanded={activePanel === "reactions"}
            title="Reactions"
            className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
          >
            <Smile className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        <button
          type="button"
          onClick={() => togglePanel("participants")}
          aria-label={`${participants.length} ${participants.length === 1 ? "participant" : "participants"}`}
          className="relative hidden h-9 items-center gap-1.5 rounded-full bg-white/10 px-3 text-sm font-medium text-white hover:bg-white/20 sm:inline-flex"
        >
          <Users className="h-4 w-4" aria-hidden="true" />
          {participants.length}
        </button>
        {canManage && (
          <button
            type="button"
            onClick={() => togglePanel("requests")}
            aria-label={`Lobby (${pendingRequests.length} waiting)`}
            className="relative hidden h-9 items-center gap-1.5 rounded-full bg-white/10 px-3 text-sm font-medium text-white hover:bg-white/20 sm:inline-flex"
          >
            <UserCheck className="h-4 w-4" aria-hidden="true" />
            {pendingRequests.length > 0 ? `Lobby (${pendingRequests.length})` : "Lobby"}
          </button>
        )}
        {/* Wide screens show every secondary control inline and hide the
            "More" menu below, so caption settings (language you're
            speaking, script, size, contrast, placement) need their own
            button here -- otherwise they'd only be reachable on narrow
            screens. */}
        <button
          type="button"
          onClick={() => togglePanel("captionSettings")}
          aria-expanded={activePanel === "captionSettings"}
          className="hidden h-9 items-center gap-1.5 rounded-full bg-white/10 px-3 text-sm font-medium text-white hover:bg-white/20 sm:inline-flex"
        >
          <Captions className="h-4 w-4" aria-hidden="true" />
          Caption settings
        </button>
        <button
          type="button"
          onClick={() => togglePanel("details")}
          aria-label="Call details"
          className="hidden h-9 items-center gap-1.5 rounded-full bg-white/10 px-3 text-sm font-medium text-white hover:bg-white/20 sm:inline-flex"
        >
          <Info className="h-4 w-4" aria-hidden="true" />
          Call details
        </button>
        <button
          type="button"
          onClick={() => togglePanel("shortcuts")}
          aria-label="Keyboard shortcuts"
          className="hidden h-9 items-center gap-1.5 rounded-full bg-white/10 px-3 text-sm font-medium text-white hover:bg-white/20 sm:inline-flex"
        >
          <Keyboard className="h-4 w-4" aria-hidden="true" />
          Shortcuts
        </button>
        {isHost && (
          <button
            type="button"
            onClick={() => setConfirmEndOpen(true)}
            className="hidden h-9 items-center gap-1.5 rounded-full bg-rose-600 px-4 text-sm font-medium text-white hover:bg-rose-500 sm:inline-flex"
          >
            <PhoneOff className="h-4 w-4" aria-hidden="true" />
            End call
          </button>
        )}

        <button
          type="button"
          onClick={() => togglePanel("more")}
          aria-label="More options"
          aria-expanded={activePanel === "more"}
          className="inline-flex h-9 items-center gap-1.5 rounded-full bg-white/10 px-3 text-sm font-medium text-white hover:bg-white/20 sm:hidden"
        >
          <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
          More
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

      {activePanel === "reactions" && (
        <div className="absolute bottom-20 left-1/2 z-30 flex -translate-x-1/2 gap-1 rounded-full bg-ink-900 p-2 shadow-popover ring-1 ring-white/10 animate-fade-in">
          {REACTION_EMOJIS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              onClick={() => sendReaction(emoji)}
              aria-label={`Send ${emoji} reaction`}
              className="flex h-9 w-9 items-center justify-center rounded-full text-lg hover:bg-white/10"
            >
              {emoji}
            </button>
          ))}
        </div>
      )}

      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-28 flex flex-col items-center gap-1">
        {floatingReactions.map((r) => (
          <span key={r.id} className="animate-rise-fade text-3xl">
            {r.emoji}
          </span>
        ))}
      </div>


      {activePanel === "details" && (
        <FloatingPanel title="Call details" onClose={() => setActivePanel(null)} labelledBy="call-details-title">
          <p className="mt-1 truncate text-sm text-ink-400">{room?.title}</p>
          <div className="mt-3 flex items-center gap-2 rounded-lg border border-white/10 bg-white/5 px-3 py-2">
            <span className="flex-1 truncate text-sm text-ink-100">{shareLink}</span>
            <CopyLinkButton link={shareLink} className="shrink-0 text-ink-300 hover:text-white" iconClassName="h-4 w-4" />
          </div>
        </FloatingPanel>
      )}

      {activePanel === "participants" && (
        <FloatingPanel title={`Participants (${participants.length})`} onClose={() => setActivePanel(null)}>
          {canManage && raisedHands.length > 0 && (
            <button
              type="button"
              onClick={lowerAllHands}
              className="mb-3 inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-xs font-medium text-white hover:bg-white/20"
            >
              <Hand className="h-3 w-3" aria-hidden="true" />
              Lower all hands
            </button>
          )}
          <ul className="mt-2 space-y-2">
            {participants.map((p) => {
              const isSelf = p.userId === user?.id;
              const isRoomHost = room && p.userId === room.host_id;
              return (
                <li key={p.userId} className="flex items-center justify-between gap-2 text-sm text-ink-100">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate">{p.displayName}</span>
                    {isSelf && <span className="shrink-0 text-xs text-ink-400">(you)</span>}
                    {!p.mediaJoined && (
                      <span className="inline-flex shrink-0 items-center gap-1 text-xs text-ink-400">
                        <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                        Joining…
                      </span>
                    )}
                    {p.role === "host" && (
                      <span className="shrink-0 inline-flex items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 text-xs text-ink-300">
                        <Crown className="h-3 w-3" aria-hidden="true" />
                        Host
                      </span>
                    )}
                    {p.role === "cohost" && (
                      <span className="shrink-0 inline-flex items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 text-xs text-ink-300">
                        <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                        Co-host
                      </span>
                    )}
                  </span>
                  {canManage && !isSelf && !isRoomHost && (
                    <span className="flex shrink-0 gap-1">
                      <button
                        type="button"
                        onClick={() => muteParticipant(p.userId)}
                        title="Mute"
                        aria-label={`Mute ${p.displayName}`}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-white/10 text-ink-300 hover:bg-white/20 hover:text-white"
                      >
                        <MicOff className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      {isHost && (
                        <button
                          type="button"
                          onClick={() => setCohost(p.userId, p.role !== "cohost")}
                          title={p.role === "cohost" ? "Remove co-host" : "Make co-host"}
                          aria-label={p.role === "cohost" ? `Remove ${p.displayName} as co-host` : `Make ${p.displayName} a co-host`}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-white/10 text-ink-300 hover:bg-white/20 hover:text-white"
                        >
                          <UserCog className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => removeParticipant(p.userId, p.displayName)}
                        title="Remove"
                        aria-label={`Remove ${p.displayName}`}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-white/10 text-ink-300 hover:bg-rose-500/20 hover:text-rose-400"
                      >
                        <UserMinus className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </span>
                  )}
                </li>
              );
            })}
          </ul>

          {canManage && removedParticipants.length > 0 && (
            <div className="mt-5 border-t border-white/10 pt-3">
              <p className="text-xs font-medium uppercase tracking-wide text-ink-400">Removed</p>
              <ul className="mt-2 space-y-2">
                {removedParticipants.map((p) => (
                  <li key={p.userId} className="flex items-center justify-between gap-2 text-sm text-ink-300">
                    <span className="truncate">{p.displayName}</span>
                    <button
                      type="button"
                      onClick={() => clearRemoval(p.userId)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-full bg-white/10 px-2.5 py-1 text-xs font-medium text-ink-100 hover:bg-white/20"
                    >
                      <UserCheck className="h-3 w-3" aria-hidden="true" />
                      Allow back in
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </FloatingPanel>
      )}

      {canManage && activePanel === "requests" && (
        <FloatingPanel title="Waiting to join" onClose={() => setActivePanel(null)}>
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

      {activePanel === "shortcuts" && (
        <FloatingPanel title="Keyboard shortcuts" onClose={() => setActivePanel(null)}>
          <ul className="mt-2 space-y-1.5 text-sm text-ink-200">
            <li className="flex justify-between"><span>Mute / unmute</span><kbd className="rounded bg-white/10 px-1.5 py-0.5 text-xs">Ctrl/⌘ + D</kbd></li>
            <li className="flex justify-between"><span>Camera on / off</span><kbd className="rounded bg-white/10 px-1.5 py-0.5 text-xs">Ctrl/⌘ + E</kbd></li>
            <li className="flex justify-between"><span>Raise / lower hand</span><kbd className="rounded bg-white/10 px-1.5 py-0.5 text-xs">Ctrl/⌘ + Alt + H</kbd></li>
            <li className="flex justify-between"><span>Open chat</span><kbd className="rounded bg-white/10 px-1.5 py-0.5 text-xs">Ctrl/⌘ + Alt + C</kbd></li>
            <li className="flex justify-between"><span>This list</span><kbd className="rounded bg-white/10 px-1.5 py-0.5 text-xs">Ctrl/⌘ + /</kbd></li>
          </ul>
        </FloatingPanel>
      )}

      {activePanel === "captionSettings" && (
        <FloatingPanel title="Caption settings" onClose={() => setActivePanel(null)}>
          <div className="mt-2 space-y-4">
            <label className="flex items-center justify-between rounded-lg border border-white/10 px-3 py-2 text-sm">
              <span className="text-ink-200">Show captions</span>
              <button
                type="button"
                role="switch"
                aria-checked={captionsOn}
                onClick={() => setCaptionsOn((v) => !v)}
                className={`h-5 w-9 shrink-0 rounded-full transition-colors ${captionsOn ? "bg-brand-500" : "bg-white/20"}`}
              >
                <span
                  className={`block h-4 w-4 translate-x-0.5 rounded-full bg-white transition-transform ${
                    captionsOn ? "translate-x-[1.125rem]" : ""
                  }`}
                />
              </button>
            </label>
            <div>
              <p className="mb-1.5 text-sm text-ink-200">Text size</p>
              <div className="flex gap-1.5">
                {Object.keys(CAPTION_TEXT_SIZE_CLASSES).map((size) => (
                  <button
                    key={size}
                    type="button"
                    aria-pressed={captionTextSize === size}
                    onClick={() => setCaptionTextSize(size)}
                    className={`flex-1 rounded-lg px-2 py-1.5 text-sm font-medium capitalize ${
                      captionTextSize === size ? "bg-brand-500 text-white" : "bg-white/10 text-ink-200 hover:bg-white/20"
                    }`}
                  >
                    {{ sm: "Small", md: "Medium", lg: "Large" }[size]}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <p className="mb-1.5 text-sm text-ink-200">Language you're speaking</p>
              <div className="flex gap-1.5">
                {["en", "hi", "hinglish"].map((lang) => (
                  <button
                    key={lang}
                    type="button"
                    aria-pressed={speakingLanguage === lang}
                    onClick={() => setSpeakingLanguage(lang)}
                    className={`flex-1 rounded-lg px-2 py-1.5 text-sm font-medium ${
                      speakingLanguage === lang ? "bg-brand-500 text-white" : "bg-white/10 text-ink-200 hover:bg-white/20"
                    }`}
                  >
                    {{ en: "English", hi: "Hindi", hinglish: "Hinglish" }[lang]}
                  </button>
                ))}
              </div>
              <p className="mt-1.5 text-xs text-ink-400">Used to caption your own voice.</p>
            </div>
            <div>
              <p className="mb-1.5 text-sm text-ink-200">Script for Hindi/Hinglish captions</p>
              <div className="flex gap-1.5">
                {["devanagari", "latin"].map((script) => (
                  <button
                    key={script}
                    type="button"
                    aria-pressed={captionScript === script}
                    onClick={() => setCaptionScript(script)}
                    className={`flex-1 rounded-lg px-2 py-1.5 text-sm font-medium ${
                      captionScript === script ? "bg-brand-500 text-white" : "bg-white/10 text-ink-200 hover:bg-white/20"
                    }`}
                  >
                    {{ devanagari: "देवनागरी", latin: "Latin" }[script]}
                  </button>
                ))}
              </div>
              <p className="mt-1.5 text-xs text-ink-400">Applies to anyone's Hindi/Hinglish captions, for you only.</p>
            </div>
            <div>
              <p className="mb-1.5 text-sm text-ink-200">Caption placement</p>
              <div className="flex gap-1.5">
                {["bottom", "top"].map((position) => (
                  <button
                    key={position}
                    type="button"
                    aria-pressed={captionPosition === position}
                    onClick={() => setCaptionPosition(position)}
                    className={`flex-1 rounded-lg px-2 py-1.5 text-sm font-medium capitalize ${
                      captionPosition === position ? "bg-brand-500 text-white" : "bg-white/10 text-ink-200 hover:bg-white/20"
                    }`}
                  >
                    {position}
                  </button>
                ))}
              </div>
            </div>
            <label className="flex items-center justify-between rounded-lg border border-white/10 px-3 py-2 text-sm">
              <span className="text-ink-200">High contrast</span>
              <button
                type="button"
                role="switch"
                aria-checked={captionHighContrast}
                onClick={() => setCaptionHighContrast((v) => !v)}
                className={`h-5 w-9 shrink-0 rounded-full transition-colors ${
                  captionHighContrast ? "bg-brand-500" : "bg-white/20"
                }`}
              >
                <span
                  className={`block h-4 w-4 translate-x-0.5 rounded-full bg-white transition-transform ${
                    captionHighContrast ? "translate-x-[1.125rem]" : ""
                  }`}
                />
              </button>
            </label>
            <p className="text-xs text-ink-400">
              Captions are auto-generated and may contain errors, especially with background noise or multiple people
              talking at once.
            </p>
          </div>
        </FloatingPanel>
      )}

      {activePanel === "more" && (
        <FloatingPanel title="More options" onClose={() => setActivePanel(null)}>
          <div className="mt-2 flex flex-col gap-1">
            <button
              type="button"
              onClick={() => setViewMode((v) => (v === "grid" ? "speaker" : "grid"))}
              className="flex items-center gap-2 rounded-lg px-2 py-2 text-left text-sm text-ink-100 hover:bg-white/10"
            >
              {viewMode === "grid" ? <Rows3 className="h-4 w-4" aria-hidden="true" /> : <LayoutGrid className="h-4 w-4" aria-hidden="true" />}
              {viewMode === "grid" ? "Switch to speaker view" : "Switch to grid view"}
            </button>
            <button
              type="button"
              onClick={() => togglePanel("reactions")}
              className="flex items-center gap-2 rounded-lg px-2 py-2 text-left text-sm text-ink-100 hover:bg-white/10"
            >
              <Smile className="h-4 w-4" aria-hidden="true" />
              Reactions
            </button>
            <button
              type="button"
              onClick={() => togglePanel("participants")}
              className="flex items-center gap-2 rounded-lg px-2 py-2 text-left text-sm text-ink-100 hover:bg-white/10"
            >
              <Users className="h-4 w-4" aria-hidden="true" />
              Participants ({participants.length})
            </button>
            {canManage && (
              <button
                type="button"
                onClick={() => togglePanel("requests")}
                className="flex items-center gap-2 rounded-lg px-2 py-2 text-left text-sm text-ink-100 hover:bg-white/10"
              >
                <UserCheck className="h-4 w-4" aria-hidden="true" />
                {pendingRequests.length > 0 ? `Lobby (${pendingRequests.length})` : "Lobby"}
              </button>
            )}
            <button
              type="button"
              onClick={() => togglePanel("details")}
              className="flex items-center gap-2 rounded-lg px-2 py-2 text-left text-sm text-ink-100 hover:bg-white/10"
            >
              <Info className="h-4 w-4" aria-hidden="true" />
              Call details
            </button>
            <button
              type="button"
              onClick={() => togglePanel("captionSettings")}
              className="flex items-center gap-2 rounded-lg px-2 py-2 text-left text-sm text-ink-100 hover:bg-white/10"
            >
              <Captions className="h-4 w-4" aria-hidden="true" />
              Caption settings
            </button>
            <button
              type="button"
              onClick={() => togglePanel("shortcuts")}
              className="flex items-center gap-2 rounded-lg px-2 py-2 text-left text-sm text-ink-100 hover:bg-white/10"
            >
              <Keyboard className="h-4 w-4" aria-hidden="true" />
              Keyboard shortcuts
            </button>
            {isHost && (
              <button
                type="button"
                onClick={() => {
                  setActivePanel(null);
                  setConfirmEndOpen(true);
                }}
                className="flex items-center gap-2 rounded-lg px-2 py-2 text-left text-sm text-rose-400 hover:bg-rose-500/10"
              >
                <PhoneOff className="h-4 w-4" aria-hidden="true" />
                End call
              </button>
            )}
          </div>
        </FloatingPanel>
      )}

      {toast && (
        <div className="absolute left-1/2 top-28 flex max-w-md -translate-x-1/2 items-start gap-2 animate-fade-in rounded-2xl bg-ink-900/95 px-4 py-2 text-sm text-white shadow-popover ring-1 ring-white/10">
          <span>{toast.text}</span>
          {toast.persistent && (
            <button
              type="button"
              onClick={() => setToast(null)}
              aria-label="Dismiss"
              className="-mr-1 shrink-0 rounded-full p-1 text-ink-300 hover:bg-white/10 hover:text-white"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      <ChatPanel
        open={activePanel === "chat"}
        onClose={() => setActivePanel(null)}
        messages={messages}
        myUserId={user?.id}
        chatInput={chatInput}
        setChatInput={setChatInput}
        onSend={send}
        readAloud={readAloud}
        setReadAloud={setReadAloud}
      />

      {confirmEndOpen && (
        <Modal
          onClose={() => setConfirmEndOpen(false)}
          labelledBy="end-call-title"
          fixed={false}
          className="w-full max-w-sm rounded-2xl bg-ink-900 p-6 text-center shadow-popover ring-1 ring-white/10"
        >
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
      </LayoutContextProvider>
    </LiveKitRoom>
  );
}

// The prefab camera/mic preview + device picker, shown once the person has
// been admitted and a token issued but before they actually enter the room —
// independent of LiveKitRoom, so it needs no connection of its own.
function PreJoinScreen({ room, user, onSubmit, onCancel }) {
  return (
    <main data-lk-theme="default" className="flex min-h-screen flex-col items-center justify-center bg-ink-950 px-6 py-10">
      <div className="mb-6 flex w-full max-w-lg items-center justify-between">
        <Logo tone="inverted" />
        <ThemeToggle />
      </div>
      {room?.title && <p className="mb-4 text-center text-sm text-ink-400">Joining "{room.title}"</p>}
      <div className="w-full max-w-lg overflow-hidden rounded-2xl ring-1 ring-white/10">
        {/* PreJoin's own "Your name" field has no effect on the call (it's
            never read back) — hidden rather than left looking like a working
            name changer. Changing your name belongs in Account settings. */}
        <style>{`.lk-prejoin #username { display: none; }`}</style>
        <PreJoin
          defaults={{ username: user?.display_name ?? "", videoEnabled: true, audioEnabled: true }}
          onSubmit={onSubmit}
          joinLabel="Join call"
          micLabel="Microphone"
          camLabel="Camera"
        />
      </div>
      <button type="button" onClick={onCancel} className="mt-4 text-sm font-medium text-ink-400 hover:text-white">
        Cancel
      </button>
    </main>
  );
}

// Tells the server once LiveKit's media connection is actually up, so
// presence can stop listing this person as "Joining…" — being admitted past
// the lobby only means the socket is connected, not that their camera/mic
// are actually in the call yet.
//
// media_joined only means anything once the server has actually admitted
// *this* socket connection (admitToRoom sets socket.data.roomId, which
// media_joined's handler needs) — so it must never fire before join_result:
// "admitted" has come back for the current connection. On a Socket.IO
// reconnect (the WebRTC/LiveKit connection can easily outlive a brief
// Wi-Fi blip at the Socket.IO layer), the old approach fired media_joined
// directly off the socket's "connect" event, racing join_room's own
// (slower, multi-query) admission — media_joined usually arrived first,
// found no roomId yet, and was dropped, leaving the UI stuck on "Joining…".
function MediaJoinedReporter({ socketRef }) {
  const state = useConnectionState();
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  // Whether *this* socket connection has been admitted yet — reset on every
  // reconnect, since socket.data (and so this admission) doesn't carry over.
  // Starts true: this component only ever mounts once `connection` is set,
  // which itself only happens after the *first* join_result: "admitted" was
  // already handled (and consumed) by Call's own listener, before this
  // component — and its own join_result listener — existed to see it.
  const admittedRef = useRef(true);

  useEffect(() => {
    const socket = socketRef.current;
    if (!socket) return undefined;

    const onConnect = () => {
      admittedRef.current = false;
    };
    const onJoinResult = (result) => {
      if (result?.status !== "admitted") return;
      admittedRef.current = true;
      if (stateRef.current === ConnectionState.Connected) {
        socket.emit("media_joined");
      }
    };
    socket.on("connect", onConnect);
    socket.on("join_result", onJoinResult);
    return () => {
      socket.off("connect", onConnect);
      socket.off("join_result", onJoinResult);
    };
  }, [socketRef]);

  useEffect(() => {
    // Covers LiveKit's own transition into Connected — first admission, or
    // a dropped-and-recovered WebRTC connection while the socket stayed up.
    if (state === ConnectionState.Connected && admittedRef.current) {
      socketRef.current?.emit("media_joined");
    }
  }, [state, socketRef]);

  return null;
}

// Watches LiveKit's own connection state; if it's stuck mid-connect for too
// long (bad server URL, firewall, LiveKit down), surfaces that instead of
// leaving the page looking frozen forever.
// A couple of LiveKit's own packaged buttons (components-react has no
// prop for this) render icon-only with no text, aria-label or title --
// invisible to screen readers. Patches each from context already in the
// DOM, and re-runs on DOM changes since LiveKit (re)creates these as
// tracks are enabled/disabled or tiles come and go, not just once on mount.
function ControlBarDeviceMenuLabels() {
  useEffect(() => {
    function labelButtons() {
      // The mic/camera device-picker chevron -- its toggle sibling in the
      // same group carries the "microphone"/"camera" source.
      document.querySelectorAll(".lk-button-group").forEach((group) => {
        const source = group.querySelector("[data-lk-source]")?.dataset.lkSource;
        const menuButton = group.querySelector(".lk-button-menu");
        if (source && menuButton && !menuButton.getAttribute("aria-label")) {
          menuButton.setAttribute("aria-label", `Choose ${source}`);
        }
      });
      // Each video tile's corner "pin to focus" toggle -- named after
      // whoever's tile it's on, read from that tile's own name label.
      document.querySelectorAll(".lk-focus-toggle-button").forEach((button) => {
        if (button.getAttribute("aria-label")) return;
        const name = button.closest(".lk-participant-tile")?.querySelector(".lk-participant-name")?.textContent?.trim();
        button.setAttribute("aria-label", name ? `Focus on ${name}` : "Focus on this participant");
      });
    }
    labelButtons();
    const observer = new MutationObserver(labelButtons);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);
  return null;
}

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

function ReconnectingBanner() {
  const state = useConnectionState();
  if (state !== ConnectionState.Reconnecting) return null;
  return (
    <div className="absolute inset-x-0 top-0 z-50 flex items-center justify-center gap-2 bg-amber-500 py-1.5 text-sm font-medium text-ink-950">
      <WifiOff className="h-4 w-4" aria-hidden="true" />
      Reconnecting…
    </div>
  );
}

// ConnectionQualityIndicator needs a participant context, which doesn't
// exist for a plain header icon (only inside a ParticipantTile) — so it's
// passed explicitly here instead of relying on the component's default.
function MyConnectionQuality() {
  const { localParticipant } = useLocalParticipant();
  return <ConnectionQualityIndicator participant={localParticipant} className="text-white" />;
}

function CallTimer() {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const start = Date.now();
    const id = setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(id);
  }, []);
  const h = Math.floor(elapsed / 3600);
  const m = Math.floor((elapsed % 3600) / 60);
  const s = elapsed % 60;
  const text = h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
  return <span>{text}</span>;
}

// Independent of LiveKit's own mic-mute state on purpose: it watches the raw
// microphone signal so it still works even though a muted published track
// stops carrying audio. Only actually opens the mic while muted — there's
// nothing useful to warn about while unmuted — and on the device chosen on
// the preview screen, not whatever the browser's default happens to be.
function MutedTalkingWarning({ onWarn, audioDeviceId }) {
  const { isMicrophoneEnabled } = useLocalParticipant();
  const lastWarnRef = useRef(0);

  useEffect(() => {
    if (isMicrophoneEnabled) return undefined;

    let stream;
    let audioCtx;
    let raf;
    let cancelled = false;

    navigator.mediaDevices
      ?.getUserMedia({ audio: audioDeviceId ? { deviceId: { exact: audioDeviceId } } : true })
      .then((s) => {
        if (cancelled) {
          s.getTracks().forEach((t) => t.stop());
          return;
        }
        stream = s;
        audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        const source = audioCtx.createMediaStreamSource(stream);
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 512;
        source.connect(analyser);
        const data = new Uint8Array(analyser.frequencyBinCount);

        function tick() {
          analyser.getByteFrequencyData(data);
          const avg = data.reduce((a, b) => a + b, 0) / data.length;
          if (avg > 18) {
            const now = Date.now();
            if (now - lastWarnRef.current > 6000) {
              lastWarnRef.current = now;
              onWarn();
            }
          }
          raf = requestAnimationFrame(tick);
        }
        tick();
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      if (raf) cancelAnimationFrame(raf);
      audioCtx?.close();
      stream?.getTracks().forEach((t) => t.stop());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isMicrophoneEnabled, audioDeviceId]);

  return null;
}

// Every shortcut requires Ctrl/Cmd (WCAG 2.1.4: a shortcut using only a
// letter/punctuation/symbol character must be turned off, remapped to need
// a modifier, or active only on focus) — so a bare letter key, as a
// screen-reader or voice-control user might press for their own purposes,
// never triggers anything here.
function KeyboardShortcuts({ onToggleHand, onOpenChat, onToggleShortcuts }) {
  const { localParticipant, isMicrophoneEnabled, isCameraEnabled } = useLocalParticipant();

  useEffect(() => {
    function onKeyDown(e) {
      const tag = document.activeElement?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || document.activeElement?.isContentEditable) return;

      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;

      const key = e.key.toLowerCase();
      if (!e.altKey && key === "d") {
        e.preventDefault();
        localParticipant.setMicrophoneEnabled(!isMicrophoneEnabled);
      } else if (!e.altKey && key === "e") {
        e.preventDefault();
        localParticipant.setCameraEnabled(!isCameraEnabled);
      } else if (e.altKey && key === "h") {
        e.preventDefault();
        onToggleHand();
      } else if (e.altKey && key === "c") {
        e.preventDefault();
        onOpenChat();
      } else if (!e.altKey && (key === "/" || key === "?")) {
        e.preventDefault();
        onToggleShortcuts();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [localParticipant, isMicrophoneEnabled, isCameraEnabled, onToggleHand, onOpenChat, onToggleShortcuts]);

  return null;
}

function BackgroundBlurToggle() {
  const { localParticipant, isCameraEnabled } = useLocalParticipant();
  const [on, setOn] = useState(false);
  const processorRef = useRef(null);

  let supported = false;
  try {
    supported = supportsBackgroundProcessors();
  } catch {
    supported = false;
  }
  if (!supported) return null;

  async function toggle() {
    const pub = localParticipant.getTrackPublication(Track.Source.Camera);
    const track = pub?.track;
    if (!track) return;
    try {
      if (on) {
        await track.stopProcessor();
        setOn(false);
      } else {
        if (!processorRef.current) processorRef.current = BackgroundBlur(10);
        await track.setProcessor(processorRef.current);
        setOn(true);
      }
    } catch {
      // Not supported in this browser (e.g. no WebGL2) — leave it off.
    }
  }

  return (
    <button
      type="button"
      onClick={toggle}
      disabled={!isCameraEnabled}
      aria-pressed={on}
      aria-label={on ? "Turn off background blur" : "Blur your background"}
      title={!isCameraEnabled ? "Turn on your camera to use background blur" : on ? "Turn off background blur" : "Blur your background"}
      className={`inline-flex h-9 w-9 items-center justify-center rounded-full transition-colors disabled:opacity-40 disabled:pointer-events-none ${
        on ? "bg-brand-600 text-white" : "bg-white/10 text-white hover:bg-white/20"
      }`}
    >
      <Sparkles className="h-4 w-4" aria-hidden="true" />
    </button>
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
      className="absolute bottom-20 left-1/2 z-30 w-full max-w-sm -translate-x-1/2 rounded-2xl bg-ink-900 p-5 shadow-popover ring-1 ring-white/10 animate-fade-in max-h-[70vh] overflow-y-auto"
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

function CallLayout({ viewMode, pinnedIdentity, onTileClick }) {
  // One tile per participant's camera, with a placeholder tile for anyone
  // whose camera is off — not one tile per track (which would also add a
  // tile for each audio-only microphone track). The captions service joins
  // as a hidden participant (kind AGENT), so it never gets a tile either.
  const tracks = useTracks([{ source: Track.Source.Camera, withPlaceholder: true }]).filter(
    (t) => t.participant.kind !== ParticipantKind.AGENT
  );
  // Fills its flex parent (a flex-1 wrapper between the header and control
  // bar) instead of subtracting their heights by hand — stays correct however
  // tall those get, including when the control bar wraps on a narrow screen.
  const height = "100%";

  function handleClick(evt) {
    if (evt?.participant?.identity) onTileClick(evt.participant.identity);
  }

  if (viewMode === "speaker" && tracks.length > 0) {
    const focusTrack =
      (pinnedIdentity && tracks.find((t) => t.participant.identity === pinnedIdentity)) ||
      tracks.find((t) => t.participant.isSpeaking) ||
      tracks[0];
    const rest = tracks.filter((t) => t !== focusTrack);
    return (
      <FocusLayoutContainer style={{ height }}>
        <CarouselLayout tracks={rest}>
          <ParticipantTile onParticipantClick={handleClick} />
        </CarouselLayout>
        <FocusLayout trackRef={focusTrack} />
      </FocusLayoutContainer>
    );
  }

  return (
    <GridLayout tracks={tracks} style={{ height }}>
      <ParticipantTile onParticipantClick={handleClick} />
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
