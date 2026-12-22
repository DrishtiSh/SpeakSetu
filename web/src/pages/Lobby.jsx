import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { usePreviewTracks } from "@livekit/components-react";
import { Track } from "livekit-client";
import { Video, VideoOff, Mic, MicOff, Loader2, XCircle, AlertTriangle, CalendarX, User } from "lucide-react";
import { connectSocket } from "../lib/socket.js";
import { getToken, joinAsGuest } from "../lib/auth.js";
import { apiFetch } from "../lib/api.js";
import { formatWithZone } from "../lib/datetime.js";
import { usePageTitle } from "../lib/usePageTitle.js";
import { loadPreflight, savePreflight } from "../lib/preflight.js";
import Button from "../components/ui/Button.jsx";
import Input from "../components/ui/Input.jsx";
import Select from "../components/ui/Select.jsx";
import Card from "../components/ui/Card.jsx";
import Logo from "../components/Logo.jsx";
import ThemeToggle from "../components/ThemeToggle.jsx";

export default function Lobby() {
  const { roomId } = useParams();
  const navigate = useNavigate();
  // "need_auth" | "connecting" | "waiting" | "denied" | "removed" | "not_found" | "ended" | "cancelled" | "error"
  const [status, setStatus] = useState(getToken() ? "connecting" : "need_auth");
  const [room, setRoom] = useState(null);
  const socketRef = useRef(null);
  usePageTitle("Lobby");

  function connectAndJoin() {
    // Close whatever socket is already open first — otherwise each retry or
    // guest sign-in opens a new connection the server counts, without ever
    // closing the one(s) before it.
    socketRef.current?.disconnect();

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

    // Socket.IO keeps retrying a failed connection on its own (exponential
    // backoff); showing "Couldn't connect" on the very first failure means a
    // retry moments later can quietly admit them, yanking them off the error
    // screen with no warning. Wait for a few consecutive failures — a real,
    // persistent problem — before giving up and showing it.
    let consecutiveFailures = 0;
    socket.on("connect_error", () => {
      consecutiveFailures += 1;
      if (consecutiveFailures >= 3) setStatus("error");
    });
    // Re-joins on every connect, including this socket's own reconnects
    // after a dropped connection — join_room is idempotent server-side, and
    // the lobby:<roomId> membership a reconnect creates a new socket for
    // needs re-establishing just as much as the very first join did.
    socket.on("connect", () => {
      consecutiveFailures = 0;
      socket.emit("join_room", { roomId });
    });
    socket.on("call_ended", () => navigate("/?callEnded=1"));

    socket.on("join_result", (result) => {
      if (result.status === "admitted") navigate(`/rooms/${roomId}/call`);
      else setStatus(result.status); // "waiting" | "denied" | "removed" | "not_found" | "ended" | "cancelled"
    });

    socket.connect();

    return socket;
  }

  useEffect(() => {
    connectAndJoin();
    return () => socketRef.current?.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId, navigate]);

  function leave() {
    socketRef.current?.disconnect();
    navigate("/");
  }

  function retry() {
    connectAndJoin();
  }

  const startsAt =
    room?.scheduled_for && room.status === "waiting" && new Date(room.scheduled_for) > new Date()
      ? formatWithZone(room.scheduled_for)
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
            <p className="mt-4 font-medium text-ink-800 dark:text-white">The host declined your request</p>
            <p className="mt-1 text-sm text-ink-600 dark:text-ink-400">You can ask to join again later.</p>
            <Button variant="secondary" className="mt-6 w-full" onClick={leave}>
              Back home
            </Button>
          </>
        ) : status === "removed" ? (
          <>
            <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-rose-50 text-rose-600 dark:bg-rose-500/10 dark:text-rose-400">
              <XCircle className="h-5 w-5" aria-hidden="true" />
            </span>
            <p className="mt-4 font-medium text-ink-800 dark:text-white">You were removed from this call</p>
            <p className="mt-1 text-sm text-ink-600 dark:text-ink-400">The host removed you from this call.</p>
            <Button variant="secondary" className="mt-6 w-full" onClick={leave}>
              Back home
            </Button>
          </>
        ) : status === "not_found" ? (
          <>
            <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-amber-50 text-amber-600 dark:bg-amber-500/10 dark:text-amber-400">
              <AlertTriangle className="h-5 w-5" aria-hidden="true" />
            </span>
            <p className="mt-4 font-medium text-ink-800 dark:text-white">We couldn't find this call</p>
            <p className="mt-1 text-sm text-ink-600 dark:text-ink-400">Check the link, or ask the host for a new one.</p>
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
            <div className="mt-6 flex gap-3">
              <Button variant="secondary" className="flex-1" onClick={leave}>
                Back home
              </Button>
              <Button variant="primary" className="flex-1" onClick={() => navigate(`/rooms/${roomId}/transcript`)}>
                View transcript
              </Button>
            </div>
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
            <DevicePreview />

            {room?.title && <p className="mt-4 truncate font-medium text-ink-800 dark:text-white">{room.title}</p>}
            {startsAt && <p className="mt-1 text-sm text-ink-600 dark:text-ink-400">Starts at {startsAt}</p>}
            {room && (
              <p className="mt-1 text-xs text-ink-600 dark:text-ink-400">
                {room.save_transcript
                  ? "Captions and chat are saved. Everyone in this call can view the transcript afterward."
                  : "Captions are shown live only — this call's transcript isn't being saved."}
              </p>
            )}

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

// A real camera/mic preview shown while waiting for the host, so a guest
// isn't flying blind — and isn't shown to the host as "in the call" before
// they've actually seen themselves and checked their mic works. Choices are
// saved to sessionStorage and read back on the call page, so there's no
// second device-setup screen after admission.
function DevicePreview() {
  const stored = useRef(loadPreflight()).current;
  const [videoEnabled, setVideoEnabled] = useState(stored?.videoEnabled ?? true);
  const [audioEnabled, setAudioEnabled] = useState(stored?.audioEnabled ?? true);
  const [videoDeviceId, setVideoDeviceId] = useState(stored?.videoDeviceId ?? "");
  const [audioDeviceId, setAudioDeviceId] = useState(stored?.audioDeviceId ?? "");
  const [videoDevices, setVideoDevices] = useState([]);
  const [audioDevices, setAudioDevices] = useState([]);
  const [deviceError, setDeviceError] = useState(null);
  const videoElRef = useRef(null);

  // usePreviewTracks' effect depends on this callback's identity, so it must
  // be stable — an inline arrow function here would re-create the tracks
  // (and re-request the camera/mic) on every single render.
  const onDeviceError = useCallback((err) => setDeviceError(err.message), []);

  // Each kind gets its own usePreviewTracks call, so toggling the mic never
  // tears down and recreates the camera track (and vice versa).
  const videoTracks = usePreviewTracks(
    { video: videoEnabled ? { deviceId: videoDeviceId || undefined } : false, audio: false },
    onDeviceError
  );
  const audioTracks = usePreviewTracks(
    { audio: audioEnabled ? { deviceId: audioDeviceId || undefined } : false, video: false },
    onDeviceError
  );

  const videoTrack = videoTracks?.find((t) => t.kind === Track.Kind.Video);

  useEffect(() => {
    if (videoTrack && videoElRef.current) {
      videoTrack.attach(videoElRef.current);
      return () => videoTrack.detach();
    }
    return undefined;
  }, [videoTrack]);

  // Device labels are blank until permission has been granted once, so
  // refresh the list once a track successfully opens.
  useEffect(() => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    navigator.mediaDevices.enumerateDevices().then((devices) => {
      setVideoDevices(devices.filter((d) => d.kind === "videoinput"));
      setAudioDevices(devices.filter((d) => d.kind === "audioinput"));
    });
  }, [videoTracks, audioTracks]);

  useEffect(() => {
    savePreflight({ videoEnabled, audioEnabled, videoDeviceId, audioDeviceId });
  }, [videoEnabled, audioEnabled, videoDeviceId, audioDeviceId]);

  return (
    <div>
      <div className="relative aspect-video w-full overflow-hidden rounded-xl bg-ink-900">
        {videoEnabled && videoTrack ? (
          <video
            ref={videoElRef}
            autoPlay
            muted
            playsInline
            className="h-full w-full object-cover [transform:scaleX(-1)]"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center">
            <VideoOff className="h-8 w-8 text-ink-500" aria-hidden="true" />
          </div>
        )}
      </div>

      <div className="mt-3 flex items-center justify-center gap-3">
        <button
          type="button"
          onClick={() => setAudioEnabled((v) => !v)}
          aria-pressed={audioEnabled}
          aria-label={audioEnabled ? "Turn off microphone" : "Turn on microphone"}
          className={`flex h-10 w-10 items-center justify-center rounded-full transition-colors ${
            audioEnabled
              ? "bg-ink-100 text-ink-700 hover:bg-ink-200 dark:bg-ink-800 dark:text-ink-200 dark:hover:bg-ink-700"
              : "bg-rose-50 text-rose-600 hover:bg-rose-100 dark:bg-rose-500/10 dark:text-rose-400"
          }`}
        >
          {audioEnabled ? <Mic className="h-4 w-4" aria-hidden="true" /> : <MicOff className="h-4 w-4" aria-hidden="true" />}
        </button>
        <button
          type="button"
          onClick={() => setVideoEnabled((v) => !v)}
          aria-pressed={videoEnabled}
          aria-label={videoEnabled ? "Turn off camera" : "Turn on camera"}
          className={`flex h-10 w-10 items-center justify-center rounded-full transition-colors ${
            videoEnabled
              ? "bg-ink-100 text-ink-700 hover:bg-ink-200 dark:bg-ink-800 dark:text-ink-200 dark:hover:bg-ink-700"
              : "bg-rose-50 text-rose-600 hover:bg-rose-100 dark:bg-rose-500/10 dark:text-rose-400"
          }`}
        >
          {videoEnabled ? <Video className="h-4 w-4" aria-hidden="true" /> : <VideoOff className="h-4 w-4" aria-hidden="true" />}
        </button>
      </div>

      {(audioDevices.length > 1 || videoDevices.length > 1) && (
        <div className="mt-3 space-y-2 text-left">
          {audioDevices.length > 1 && (
            <Select aria-label="Microphone" value={audioDeviceId} onChange={(e) => setAudioDeviceId(e.target.value)}>
              {audioDevices.map((d) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label || "Microphone"}
                </option>
              ))}
            </Select>
          )}
          {videoDevices.length > 1 && (
            <Select aria-label="Camera" value={videoDeviceId} onChange={(e) => setVideoDeviceId(e.target.value)}>
              {videoDevices.map((d) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label || "Camera"}
                </option>
              ))}
            </Select>
          )}
        </div>
      )}

      {deviceError && (
        <p className="mt-2 text-xs text-rose-600 dark:text-rose-400">
          Couldn't access your camera or microphone. Check your browser's permissions.
        </p>
      )}
    </div>
  );
}
