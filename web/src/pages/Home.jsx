import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { login, register, logout, getUser } from "../lib/auth.js";
import { apiFetch } from "../lib/api.js";

export default function Home() {
  const [user, setUser] = useState(getUser());
  const [mode, setMode] = useState("login"); // "login" | "register"
  const [form, setForm] = useState({ email: "", password: "", displayName: "", spokenLanguage: "en" });
  const [error, setError] = useState(null);
  const [rooms, setRooms] = useState([]);
  const [title, setTitle] = useState("");
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = params.get("next");

  useEffect(() => {
    if (!user) return;
    apiFetch("/api/rooms").then(setRooms).catch((err) => setError(err.message));
  }, [user]);

  async function handleSubmit(e) {
    e.preventDefault();
    setError(null);
    try {
      const data = mode === "login" ? await login(form) : await register(form);
      setUser(data.user);
      if (next) navigate(next);
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleCreateCall(e) {
    e.preventDefault();
    setError(null);
    try {
      const room = await apiFetch("/api/rooms", { method: "POST", body: JSON.stringify({ title }) });
      navigate(`/rooms/${room.id}/call`);
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleLogout() {
    await logout();
    setUser(null);
    setRooms([]);
  }

  if (!user) {
    return (
      <main className="min-h-screen flex items-center justify-center bg-gray-50">
        <form onSubmit={handleSubmit} className="bg-white shadow rounded-lg p-8 w-full max-w-sm space-y-4">
          <h1 className="text-xl font-semibold">SpeakSetu</h1>
          {next && <p className="text-sm text-gray-500">Sign in to join the call you opened.</p>}
          <input
            type="email"
            required
            placeholder="Email"
            className="w-full border rounded px-3 py-2"
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
          />
          <input
            type="password"
            required
            placeholder="Password"
            className="w-full border rounded px-3 py-2"
            value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })}
          />
          {mode === "register" && (
            <>
              <input
                required
                placeholder="Display name"
                className="w-full border rounded px-3 py-2"
                value={form.displayName}
                onChange={(e) => setForm({ ...form, displayName: e.target.value })}
              />
              <select
                className="w-full border rounded px-3 py-2"
                value={form.spokenLanguage}
                onChange={(e) => setForm({ ...form, spokenLanguage: e.target.value })}
              >
                <option value="en">English</option>
                <option value="hi">Hindi</option>
              </select>
            </>
          )}
          {error && <p className="text-sm text-red-600">{error}</p>}
          <button type="submit" className="w-full bg-blue-600 text-white rounded px-3 py-2">
            {mode === "login" ? "Log in" : "Register"}
          </button>
          <button
            type="button"
            className="w-full text-sm text-blue-600 underline"
            onClick={() => setMode(mode === "login" ? "register" : "login")}
          >
            {mode === "login" ? "Need an account? Register" : "Have an account? Log in"}
          </button>
        </form>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-gray-50 p-8">
      <div className="max-w-2xl mx-auto space-y-6">
        <div className="flex items-center justify-between">
          <h1 className="text-xl font-semibold">Hi, {user.display_name}</h1>
          <button onClick={handleLogout} className="text-sm text-blue-600 underline">
            Log out
          </button>
        </div>

        <form onSubmit={handleCreateCall} className="flex gap-2">
          <input
            required
            placeholder="Call title"
            className="flex-1 border rounded px-3 py-2"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <button type="submit" className="bg-blue-600 text-white rounded px-4 py-2">
            Create a call
          </button>
        </form>

        {error && <p className="text-sm text-red-600">{error}</p>}

        <div>
          <h2 className="font-medium mb-2">Your past calls</h2>
          <ul className="space-y-2">
            {rooms.map((room) => (
              <li key={room.id}>
                <a href={`/rooms/${room.id}/call`} className="text-blue-600 underline">
                  {room.title}
                </a>{" "}
                <span className="text-sm text-gray-500">({room.status})</span>
              </li>
            ))}
            {rooms.length === 0 && <li className="text-sm text-gray-500">No calls yet.</li>}
          </ul>
        </div>
      </div>
    </main>
  );
}
