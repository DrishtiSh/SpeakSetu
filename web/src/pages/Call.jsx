import { useEffect, useState } from "react";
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
import { AlertTriangle, Loader2 } from "lucide-react";
import "@livekit/components-styles";

import { apiFetch } from "../lib/api.js";
import { getToken as getAuthToken } from "../lib/auth.js";
import Logo from "../components/Logo.jsx";
import Button from "../components/ui/Button.jsx";
import Badge from "../components/ui/Badge.jsx";

// TODO (Milestone 2+): captions under each tile, chat, raise hand, typed speech.
export default function Call() {
  const { roomId } = useParams();
  const navigate = useNavigate();
  const [room, setRoom] = useState(null);
  const [connection, setConnection] = useState(null); // { token, url }
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!getAuthToken()) {
      navigate(`/?next=/rooms/${roomId}/call`);
      return;
    }
    Promise.all([apiFetch(`/api/rooms/${roomId}`), apiFetch(`/api/rooms/${roomId}/token`, { method: "POST" })])
      .then(([roomInfo, tokenInfo]) => {
        setRoom(roomInfo);
        setConnection(tokenInfo);
      })
      .catch((err) => setError(err.message));
  }, [roomId, navigate]);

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
      className="bg-ink-950"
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
      <div className="border-t border-white/10 bg-ink-950 py-2">
        <ControlBar controls={{ chat: false, screenShare: false, settings: false }} />
      </div>
      <RoomAudioRenderer />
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
