import { Routes, Route } from "react-router-dom";
import Home from "./pages/Home.jsx";
import Lobby from "./pages/Lobby.jsx";
import Call from "./pages/Call.jsx";
import Transcript from "./pages/Transcript.jsx";
import NotFound from "./pages/NotFound.jsx";

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/rooms/:roomId/lobby" element={<Lobby />} />
      <Route path="/rooms/:roomId/call" element={<Call />} />
      <Route path="/rooms/:roomId/transcript" element={<Transcript />} />
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}
