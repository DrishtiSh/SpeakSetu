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
import "@livekit/components-styles";

import { apiFetch } from "../lib/api.js";
import { getToken as getAuthToken } from "../lib/auth.js";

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
      <main className="min-h-screen flex items-center justify-center">
        <p className="text-red-600">{error}</p>
      </main>
    );
  }

  if (!connection) {
    return (
      <main className="min-h-screen flex items-center justify-center">
        <p>Connecting…</p>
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
      onDisconnected={() => navigate("/")}
    >
      <div className="flex items-center justify-between px-4 py-2 bg-gray-900 text-white">
        <h1 className="font-medium">{room?.title}</h1>
      </div>
      <CallLayout />
      <ControlBar controls={{ chat: false, screenShare: false, settings: false }} />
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
    <GridLayout tracks={tracks} style={{ height: "calc(100vh - 112px)" }}>
      <ParticipantTile />
    </GridLayout>
  );
}
