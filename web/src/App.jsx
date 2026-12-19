import { Routes, Route } from "react-router-dom";
import Home from "./pages/Home.jsx";
import Lobby from "./pages/Lobby.jsx";
import Call from "./pages/Call.jsx";
import Transcript from "./pages/Transcript.jsx";
import Account from "./pages/Account.jsx";
import Privacy from "./pages/Privacy.jsx";
import NotFound from "./pages/NotFound.jsx";

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/account" element={<Account />} />
      <Route path="/privacy" element={<Privacy />} />
      <Route path="/rooms/:roomId/lobby" element={<Lobby />} />
      <Route path="/rooms/:roomId/call" element={<Call />} />
      <Route path="/rooms/:roomId/transcript" element={<Transcript />} />
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}
