import { useEffect, useState } from "react";
import { useNavigate, useSearchParams, Link } from "react-router-dom";
import { Mail, Lock, User, LogOut, Plus, Video, ArrowLeft } from "lucide-react";
import { login, register, logout, getUser } from "../lib/auth.js";
import { apiFetch } from "../lib/api.js";
import Button from "../components/ui/Button.jsx";
import Input from "../components/ui/Input.jsx";
import Select from "../components/ui/Select.jsx";
import Card from "../components/ui/Card.jsx";
import Badge from "../components/ui/Badge.jsx";
import Logo from "../components/Logo.jsx";
import ThemeToggle from "../components/ThemeToggle.jsx";
import Landing from "./Landing.jsx";

export default function Home() {
  const [user, setUser] = useState(getUser());
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = params.get("next");

  // A deep link into a specific call skips the marketing page entirely.
  const [screen, setScreen] = useState(next ? "auth" : "landing");
  const [authMode, setAuthMode] = useState("login");

  function handleAuthed(authedUser) {
    setUser(authedUser);
    if (next) navigate(next);
  }

  function openAuth(mode) {
    setAuthMode(mode);
    setScreen("auth");
  }

  if (user) {
    return <Dashboard user={user} onLogout={() => setUser(null)} />;
  }

  if (screen === "auth") {
    return (
      <AuthScreen
        next={next}
        mode={authMode}
        setMode={setAuthMode}
        onAuthed={handleAuthed}
        onBack={next ? null : () => setScreen("landing")}
      />
    );
  }

  return <Landing onGetStarted={() => openAuth("register")} onLogin={() => openAuth("login")} />;
}

function AuthScreen({ next, mode, setMode, onAuthed, onBack }) {
  const [form, setForm] = useState({ email: "", password: "", displayName: "", spokenLanguage: "en" });
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const data = mode === "login" ? await login(form) : await register(form);
      onAuthed(data.user);
    } catch (err) {
      setError(mode === "login" ? "Couldn't sign you in — check your email and password." : err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="grid min-h-screen lg:grid-cols-2">
      {/* Brand panel */}
      <div className="relative hidden flex-col justify-between overflow-hidden bg-brand-700 p-12 text-white lg:flex">
        <div
          className="pointer-events-none absolute inset-0 opacity-20"
          style={{
            backgroundImage:
              "radial-gradient(circle at 20% 20%, white 0, transparent 35%), radial-gradient(circle at 80% 70%, white 0, transparent 40%)",
          }}
          aria-hidden="true"
        />
        <Logo tone="inverted" hindi className="relative" />

        <div className="relative space-y-3">
          <h1 className="font-display text-3xl font-bold leading-tight">Live captions for every call.</h1>
          <p className="text-brand-100">
            Open-source video calls with live captions, typed-speech read-aloud, and a
            transcript when you're done — built for deaf and hard-of-hearing users first.
          </p>
        </div>

        <p className="relative text-sm text-brand-200">Free and open source · self-hostable</p>
      </div>

      {/* Auth form */}
      <div className="flex items-center justify-center bg-ink-50 p-6 dark:bg-ink-950 sm:p-12">
        <div className="w-full max-w-sm animate-fade-in">
          <div className="mb-8 flex items-center">
            <Logo hindi className="lg:hidden" />
            <div className="ml-auto flex items-center gap-3">
              {onBack && (
                <button
                  type="button"
                  onClick={onBack}
                  className="inline-flex items-center gap-1.5 text-sm font-medium text-ink-500 hover:text-brand-700 dark:text-ink-400 dark:hover:text-brand-400"
                >
                  <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                  Back
                </button>
              )}
              <ThemeToggle />
            </div>
          </div>

          <h2 className="text-xl font-semibold text-ink-900 dark:text-white">
            {mode === "login" ? "Welcome back" : "Create your account"}
          </h2>
          <p className="mt-1 text-sm text-ink-500 dark:text-ink-400">
            {next
              ? "Sign in to join the call you opened."
              : mode === "login"
              ? "Sign in to start or join a call."
              : "Set up captions and typed speech for your calls."}
          </p>

          <form onSubmit={handleSubmit} className="mt-6 space-y-4" noValidate>
            <Input
              label="Email"
              type="email"
              autoComplete="email"
              required
              icon={Mail}
              placeholder="you@example.com"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
            />
            <Input
              label="Password"
              type="password"
              autoComplete={mode === "login" ? "current-password" : "new-password"}
              required
              icon={Lock}
              placeholder="••••••••"
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
            />

            {mode === "register" && (
              <>
                <Input
                  label="Display name"
                  required
                  icon={User}
                  placeholder="How others will see you"
                  value={form.displayName}
                  onChange={(e) => setForm({ ...form, displayName: e.target.value })}
                />
                <Select
                  label="Spoken language"
                  value={form.spokenLanguage}
                  onChange={(e) => setForm({ ...form, spokenLanguage: e.target.value })}
                >
                  <option value="en">English</option>
                  <option value="hi">Hindi</option>
                </Select>
              </>
            )}

            {error && (
              <p
                role="alert"
                className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:bg-rose-500/10 dark:text-rose-300"
              >
                {error}
              </p>
            )}

            <Button type="submit" size="lg" loading={loading} className="w-full">
              {mode === "login" ? "Log in" : "Create account"}
            </Button>
          </form>

          <button
            type="button"
            className="mt-5 w-full rounded-lg py-1 text-center text-sm text-ink-500 hover:text-brand-700 dark:text-ink-400 dark:hover:text-brand-400"
            onClick={() => setMode(mode === "login" ? "register" : "login")}
          >
            {mode === "login" ? (
              <>
                Need an account?{" "}
                <span className="font-medium text-brand-600 dark:text-brand-400">Register</span>
              </>
            ) : (
              <>
                Have an account?{" "}
                <span className="font-medium text-brand-600 dark:text-brand-400">Log in</span>
              </>
            )}
          </button>
        </div>
      </div>
    </main>
  );
}

function Dashboard({ user, onLogout }) {
  const [rooms, setRooms] = useState([]);
  const [title, setTitle] = useState("");
  const [error, setError] = useState(null);
  const [creating, setCreating] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    apiFetch("/api/rooms").then(setRooms).catch((err) => setError(err.message));
  }, []);

  async function handleLogout() {
    await logout();
    onLogout();
  }

  async function handleCreateCall(e) {
    e.preventDefault();
    if (!title.trim()) return;
    setError(null);
    setCreating(true);
    try {
      const room = await apiFetch("/api/rooms", { method: "POST", body: JSON.stringify({ title }) });
      navigate(`/rooms/${room.id}/lobby`);
    } catch (err) {
      setError(err.message);
      setCreating(false);
    }
  }

  return (
    <main className="min-h-screen bg-ink-50 dark:bg-ink-950">
      <header className="border-b border-ink-100 bg-white dark:border-ink-800 dark:bg-ink-900">
        <div className="mx-auto flex max-w-4xl items-center justify-between px-6 py-4">
          <Logo hindi />
          <div className="flex items-center gap-2">
            <span className="hidden text-sm text-ink-500 dark:text-ink-400 sm:inline">
              Signed in as <span className="font-medium text-ink-800 dark:text-ink-200">{user.display_name}</span>
            </span>
            <ThemeToggle />
            <Button variant="ghost" size="sm" onClick={handleLogout}>
              <LogOut className="h-4 w-4" aria-hidden="true" />
              Log out
            </Button>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-4xl space-y-8 px-6 py-10">
        <Card className="p-6">
          <h1 className="text-lg font-semibold text-ink-900 dark:text-white">Start a call</h1>
          <p className="mt-1 text-sm text-ink-500 dark:text-ink-400">
            Give it a name — you'll get a link to share with everyone joining.
          </p>
          <form onSubmit={handleCreateCall} className="mt-4 flex flex-col gap-3 sm:flex-row">
            <Input
              required
              placeholder="e.g. Weekly team sync"
              className="flex-1"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              aria-label="Call title"
            />
            <Button type="submit" loading={creating} className="sm:w-auto">
              <Plus className="h-4 w-4" aria-hidden="true" />
              Create a call
            </Button>
          </form>
          {error && <p className="mt-3 text-sm text-rose-600 dark:text-rose-400">{error}</p>}
        </Card>

        <section>
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-ink-500 dark:text-ink-400">
            Your calls
          </h2>

          {rooms.length === 0 ? (
            <Card className="flex flex-col items-center gap-2 px-6 py-12 text-center">
              <span className="flex h-11 w-11 items-center justify-center rounded-full bg-brand-50 text-brand-600 dark:bg-brand-500/10 dark:text-brand-300">
                <Video className="h-5 w-5" aria-hidden="true" />
              </span>
              <p className="font-medium text-ink-700 dark:text-ink-200">No calls yet</p>
              <p className="text-sm text-ink-500 dark:text-ink-400">Create your first call above to get started.</p>
            </Card>
          ) : (
            <Card className="divide-y divide-ink-100 overflow-hidden dark:divide-ink-800">
              {rooms.map((room) => (
                <Link
                  key={room.id}
                  to={`/rooms/${room.id}/lobby`}
                  className="flex items-center justify-between gap-4 px-5 py-4 transition-colors hover:bg-ink-50 dark:hover:bg-ink-800"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-ink-100 text-ink-500 dark:bg-ink-800 dark:text-ink-400">
                      <Video className="h-4 w-4" aria-hidden="true" />
                    </span>
                    <span className="truncate font-medium text-ink-800 dark:text-ink-100">{room.title}</span>
                  </div>
                  <Badge status={room.status}>{room.status}</Badge>
                </Link>
              ))}
            </Card>
          )}
        </section>
      </div>
    </main>
  );
}
