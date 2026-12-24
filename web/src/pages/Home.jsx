import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams, Link } from "react-router-dom";
import {
  Mail,
  Lock,
  User,
  LogOut,
  Plus,
  Video,
  ArrowLeft,
  LogIn,
  X,
  Eye,
  EyeOff,
  CalendarClock,
  Pencil,
  Trash2,
  Download,
  Bell,
  Settings,
  KeyRound,
  ChevronRight,
} from "lucide-react";
import {
  login,
  register,
  logout,
  getUser,
  getToken,
  forgotPassword,
  resetPassword,
  verifyEmail,
  resendVerificationEmail,
  oauthStartUrl,
  completeOAuth,
} from "../lib/auth.js";
import { apiFetch } from "../lib/api.js";
import { connectSocket } from "../lib/socket.js";
import { downloadIcs } from "../lib/ics.js";
import { formatWithZone } from "../lib/datetime.js";
import Button from "../components/ui/Button.jsx";
import Input from "../components/ui/Input.jsx";
import Select from "../components/ui/Select.jsx";
import Card from "../components/ui/Card.jsx";
import Badge from "../components/ui/Badge.jsx";
import CopyLinkButton from "../components/ui/CopyLinkButton.jsx";
import ParticipantPicker from "../components/ui/ParticipantPicker.jsx";
import Modal from "../components/ui/Modal.jsx";
import Logo from "../components/Logo.jsx";
import ThemeToggle from "../components/ThemeToggle.jsx";
import { GoogleIcon, MicrosoftIcon } from "../components/BrandIcons.jsx";
import Landing from "./Landing.jsx";
import { extractRoomId } from "../lib/rooms.js";
import { useOauthProviders } from "../lib/useOauthProviders.js";
import { usePageTitle } from "../lib/usePageTitle.js";

const ROOM_STATUS_LABELS = { waiting: "Not started", live: "Live", ended: "Ended", cancelled: "Cancelled" };

function hostLabel(room) {
  if (room.is_host) return "Hosted by you";
  if (room.is_invited) return `Invited by ${room.host_display_name}`;
  return `Hosted by ${room.host_display_name}`;
}

export default function Home() {
  const [user, setUser] = useState(getUser());
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = params.get("next");
  const resetToken = params.get("reset");
  const verifyToken = params.get("verify");
  // The backend puts this in the URL *fragment*, not the query string — a
  // signed login token is sensitive enough that it shouldn't end up in
  // browser history or a server/proxy access log, and fragments are never
  // sent to a server at all. useSearchParams only sees the query string, so
  // this is read directly off location.hash, once, on mount.
  const [oauthPayload] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get("oauth"));
  const [callEndedBanner, setCallEndedBanner] = useState(Boolean(params.get("callEnded")));
  const [sessionExpiredBanner, setSessionExpiredBanner] = useState(Boolean(params.get("sessionExpired")));
  const oauthError = params.get("oauthError");
  const [oauthErrorBanner, setOauthErrorBanner] = useState(Boolean(oauthError));

  // A deep link into a specific call, an expired session, or a failed
  // OAuth attempt skips the marketing page entirely and goes straight to
  // logging back in.
  const [screen, setScreen] = useState(next || sessionExpiredBanner || oauthErrorBanner ? "auth" : "landing");
  const [authMode, setAuthMode] = useState("login");

  function handleAuthed(authedUser) {
    setUser(authedUser);
    if (next) navigate(next);
  }

  // Lands here once after the Google/Microsoft redirect round trip — the
  // backend's callback put {token, user} straight in the URL (see
  // web/src/lib/auth.js's oauthStartUrl/completeOAuth). Consume it once and
  // scrub it from the address bar; it's a signed token, not something that
  // should linger in browser history. Always `replace`, even when moving on
  // to `next` — a plain `navigate(next)` (push) would leave the current
  // entry, URL fragment and all, one Back press away. This intentionally
  // doesn't go through handleAuthed (which pushes for its other caller, the
  // plain email/password form, where there's no token in the URL to worry
  // about either way).
  useEffect(() => {
    if (!oauthPayload) return;
    try {
      const { user: authedUser } = completeOAuth(oauthPayload);
      setUser(authedUser);
    } finally {
      navigate(next ?? "/", { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [oauthPayload]);

  if (resetToken) {
    return <ResetPasswordScreen token={resetToken} onDone={() => navigate("/")} />;
  }

  if (verifyToken) {
    return <VerifyEmailScreen token={verifyToken} onDone={() => navigate("/")} />;
  }

  function openAuth(mode) {
    setAuthMode(mode);
    setScreen("auth");
  }

  const banner = (callEndedBanner || sessionExpiredBanner || oauthErrorBanner) && (
    <div className="flex items-center justify-between gap-3 bg-ink-900 px-6 py-2.5 text-sm text-white">
      <span>
        {oauthErrorBanner
          ? oauthError === "account_exists"
            ? "An account already exists for that email. Log in with your password, then link Google/Microsoft from Account settings."
            : "That sign-in didn't go through. Try again, or use your email and password."
          : sessionExpiredBanner
            ? "Your session expired — log in again to continue."
            : "The host ended the call."}
      </span>
      <button
        type="button"
        onClick={() => {
          setCallEndedBanner(false);
          setSessionExpiredBanner(false);
          setOauthErrorBanner(false);
        }}
        aria-label="Dismiss"
        className="shrink-0 rounded-full p-1 hover:bg-white/10"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );

  if (user) {
    return (
      <>
        {banner}
        <Dashboard user={user} onLogout={() => setUser(null)} />
      </>
    );
  }

  if (screen === "auth") {
    return (
      <>
        {banner}
        <AuthScreen
          next={next}
          mode={authMode}
          setMode={setAuthMode}
          onAuthed={handleAuthed}
          onBack={next ? null : () => setScreen("landing")}
        />
      </>
    );
  }

  return (
    <>
      {banner}
      <Landing onGetStarted={() => openAuth("register")} onLogin={() => openAuth("login")} />
    </>
  );
}

function AuthScreen({ next, mode, setMode, onAuthed, onBack }) {
  const oauthProviders = useOauthProviders();
  const [form, setForm] = useState({ email: "", password: "", confirmPassword: "", displayName: "", spokenLanguage: "en" });
  const [fieldErrors, setFieldErrors] = useState({});
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [forgotOpen, setForgotOpen] = useState(false);
  usePageTitle(mode === "login" ? "Log in" : "Create account");

  async function handleSubmit(e) {
    e.preventDefault();
    setError(null);

    const errors = {};
    if (!form.email.trim()) errors.email = "Enter your email";
    if (!form.password) errors.password = "Enter your password";
    if (mode === "register") {
      if (!form.displayName.trim()) errors.displayName = "Enter your name";
      if (form.password && form.confirmPassword && form.password !== form.confirmPassword) {
        errors.confirmPassword = "Those passwords don't match.";
      }
    }
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;

    setLoading(true);
    try {
      const data = mode === "login" ? await login(form) : await register(form);
      onAuthed(data.user);
    } catch (err) {
      setError(mode === "login" && err.status === 401 ? "Couldn't log you in — check your email and password." : err.message);
    } finally {
      setLoading(false);
    }
  }

  const passwordToggle = (
    <button
      type="button"
      tabIndex={-1}
      onClick={() => setShowPassword((v) => !v)}
      className="text-ink-600 hover:text-ink-700 dark:text-ink-400 dark:hover:text-ink-200"
      aria-label={showPassword ? "Hide password" : "Show password"}
    >
      {showPassword ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
    </button>
  );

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
            Open-source video calls with live captions, typed messages read aloud, and a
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
                  className="inline-flex items-center gap-1.5 text-sm font-medium text-ink-600 hover:text-brand-700 dark:text-ink-400 dark:hover:text-brand-400"
                >
                  <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                  Back
                </button>
              )}
              <ThemeToggle />
            </div>
          </div>

          <h2 className="text-xl font-semibold text-ink-900 dark:text-white">
            {forgotOpen ? "Reset your password" : mode === "login" ? "Welcome back" : "Create your account"}
          </h2>
          <p className="mt-1 text-sm text-ink-600 dark:text-ink-400">
            {forgotOpen
              ? "Enter your email and we'll send you a link to reset it."
              : next
              ? "Log in to join the call you opened."
              : mode === "login"
              ? "Log in to start or join a call."
              : "Set up captions and typed speech for your calls."}
          </p>

          {forgotOpen ? (
            <ForgotPasswordForm onBack={() => setForgotOpen(false)} />
          ) : (
          <form onSubmit={handleSubmit} className="mt-6 space-y-4" noValidate>
            {mode === "register" && (
              <Input
                label="Your name"
                required
                icon={User}
                placeholder="Shown to others on calls"
                error={fieldErrors.displayName}
                value={form.displayName}
                onChange={(e) => setForm({ ...form, displayName: e.target.value })}
              />
            )}
            <Input
              label="Email"
              type="email"
              autoComplete="email"
              required
              icon={Mail}
              placeholder="you@example.com"
              error={fieldErrors.email}
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
            />
            <div>
              <Input
                label="Password"
                type={showPassword ? "text" : "password"}
                autoComplete={mode === "login" ? "current-password" : "new-password"}
                required
                icon={Lock}
                trailing={passwordToggle}
                error={fieldErrors.password}
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
              />
              {mode === "register" && !fieldErrors.password && (
                <p className="mt-1.5 text-xs text-ink-600 dark:text-ink-400">At least 8 characters</p>
              )}
            </div>
            {mode === "login" && (
              <button
                type="button"
                onClick={() => setForgotOpen(true)}
                className="-mt-2 block text-sm font-medium text-brand-600 hover:text-brand-700 dark:text-ink-400 dark:hover:text-brand-400"
              >
                Forgot password?
              </button>
            )}

            {mode === "register" && (
              <>
                <Input
                  label="Confirm password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password"
                  required
                  icon={Lock}
                  trailing={passwordToggle}
                  error={fieldErrors.confirmPassword}
                  value={form.confirmPassword}
                  onChange={(e) => setForm({ ...form, confirmPassword: e.target.value })}
                />
                <div>
                  <Select
                    label="Language you speak on calls"
                    value={form.spokenLanguage}
                    onChange={(e) => setForm({ ...form, spokenLanguage: e.target.value })}
                  >
                    <option value="en">English</option>
                    <option value="hi">Hindi</option>
                    <option value="hinglish">Hinglish</option>
                  </Select>
                  <p className="mt-1.5 text-xs text-ink-600 dark:text-ink-400">Used for your captions</p>
                </div>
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
          )}

          {!forgotOpen && (oauthProviders.google || oauthProviders.microsoft) && (
            <>
              <div className="my-5 flex items-center gap-3">
                <div className="h-px flex-1 bg-ink-200 dark:bg-ink-700" />
                <span className="text-xs font-medium uppercase tracking-wide text-ink-600 dark:text-ink-400">or</span>
                <div className="h-px flex-1 bg-ink-200 dark:bg-ink-700" />
              </div>
              <div className="space-y-2.5">
                {oauthProviders.google && (
                  <Button href={oauthStartUrl("google", next)} variant="secondary" size="lg" className="w-full">
                    <GoogleIcon className="h-4 w-4" />
                    Continue with Google
                  </Button>
                )}
                {oauthProviders.microsoft && (
                  <Button href={oauthStartUrl("microsoft", next)} variant="secondary" size="lg" className="w-full">
                    <MicrosoftIcon className="h-4 w-4" />
                    Continue with Microsoft
                  </Button>
                )}
              </div>
            </>
          )}

          {!forgotOpen && (
            <button
              type="button"
              className="mt-5 w-full rounded-lg py-1 text-center text-sm text-ink-600 hover:text-brand-700 dark:text-ink-400 dark:hover:text-brand-400"
              onClick={() => setMode(mode === "login" ? "register" : "login")}
            >
              {mode === "login" ? (
                <>
                  New here?{" "}
                  <span className="font-medium text-brand-600 dark:text-brand-400">Create an account</span>
                </>
              ) : (
                <>
                  Have an account?{" "}
                  <span className="font-medium text-brand-600 dark:text-brand-400">Log in</span>
                </>
              )}
            </button>
          )}
        </div>
      </div>
    </main>
  );
}

function ForgotPasswordForm({ onBack }) {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setLoading(true);
    try {
      await forgotPassword(email);
    } finally {
      // Always show the same confirmation, whether or not the account
      // exists — the backend deliberately gives no signal either way.
      setLoading(false);
      setSent(true);
    }
  }

  if (sent) {
    return (
      <div className="mt-6 space-y-4">
        <p className="rounded-lg bg-brand-50 px-3 py-2 text-sm text-brand-700 dark:bg-brand-500/10 dark:text-brand-300">
          If an account exists for that email, a reset link is on its way.
        </p>
        <Button variant="secondary" className="w-full" onClick={onBack}>
          Back to log in
        </Button>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="mt-6 space-y-4" noValidate>
      <Input
        label="Email"
        type="email"
        autoComplete="email"
        required
        icon={Mail}
        placeholder="you@example.com"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
      />
      <Button type="submit" size="lg" loading={loading} className="w-full">
        Send reset link
      </Button>
      <button
        type="button"
        onClick={onBack}
        className="w-full text-center text-sm font-medium text-ink-600 hover:text-brand-700 dark:text-ink-400 dark:hover:text-brand-400"
      >
        Back to log in
      </button>
    </form>
  );
}

function VerifyEmailScreen({ token, onDone }) {
  const [status, setStatus] = useState("verifying"); // "verifying" | "done" | "error"
  // The verify token is single-use server-side -- in dev, StrictMode fires
  // this effect twice, and without this guard both calls go out: the first
  // verifies and consumes the token, the second then gets
  // verify_link_invalid back, and whichever resolves last wins, sometimes
  // showing the error screen after a verification that actually succeeded.
  const verifiedRef = useRef(false);
  usePageTitle("Verify email");

  useEffect(() => {
    if (verifiedRef.current) return;
    verifiedRef.current = true;
    verifyEmail(token)
      .then(() => setStatus("done"))
      .catch(() => setStatus("error"));
  }, [token]);

  return (
    <main className="flex min-h-screen items-center justify-center bg-ink-50 px-6 dark:bg-ink-950">
      <Card className="w-full max-w-sm p-8 text-center">
        <div className="mb-6 flex items-center justify-between">
          <Logo hindi />
          <ThemeToggle />
        </div>
        {status === "verifying" && <p className="text-sm text-ink-600 dark:text-ink-400">Verifying your email…</p>}
        {status === "done" && (
          <>
            <h1 className="text-xl font-semibold text-ink-900 dark:text-white">Email verified</h1>
            <p className="mt-2 text-sm text-ink-600 dark:text-ink-400">Your email address is confirmed.</p>
            <Button className="mt-5 w-full" onClick={onDone}>
              Continue
            </Button>
          </>
        )}
        {status === "error" && (
          <>
            <h1 className="text-xl font-semibold text-ink-900 dark:text-white">Link invalid or expired</h1>
            <p className="mt-2 text-sm text-ink-600 dark:text-ink-400">
              This verification link no longer works. You can request a new one from your dashboard.
            </p>
            <Button className="mt-5 w-full" onClick={onDone}>
              Continue
            </Button>
          </>
        )}
      </Card>
    </main>
  );
}

function ResetPasswordScreen({ token, onDone }) {
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(false);
  usePageTitle("Reset password");

  async function handleSubmit(e) {
    e.preventDefault();
    setError(null);
    if (password !== confirmPassword) {
      setError("Those passwords don't match.");
      return;
    }
    setLoading(true);
    try {
      await resetPassword(token, password);
      setDone(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  const toggle = (
    <button
      type="button"
      tabIndex={-1}
      onClick={() => setShowPassword((v) => !v)}
      className="text-ink-600 hover:text-ink-700 dark:text-ink-400 dark:hover:text-ink-200"
      aria-label={showPassword ? "Hide password" : "Show password"}
    >
      {showPassword ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
    </button>
  );

  return (
    <main className="flex min-h-screen items-center justify-center bg-ink-50 px-6 dark:bg-ink-950">
      <Card className="w-full max-w-sm p-8">
        <div className="mb-6 flex items-center justify-between">
          <Logo hindi />
          <ThemeToggle />
        </div>
        <h1 className="text-xl font-semibold text-ink-900 dark:text-white">Set a new password</h1>
        {done ? (
          <>
            <p className="mt-2 text-sm text-ink-600 dark:text-ink-400">Your password has been changed.</p>
            <Button className="mt-5 w-full" onClick={onDone}>
              Log in
            </Button>
          </>
        ) : (
          <form onSubmit={handleSubmit} className="mt-5 space-y-4" noValidate>
            <Input
              label="New password"
              type={showPassword ? "text" : "password"}
              autoComplete="new-password"
              required
              icon={KeyRound}
              trailing={toggle}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <Input
              label="Confirm new password"
              type={showPassword ? "text" : "password"}
              autoComplete="new-password"
              required
              icon={KeyRound}
              trailing={toggle}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
            />
            {error && <p className="text-sm text-rose-600 dark:text-rose-400">{error}</p>}
            <Button type="submit" loading={loading} className="w-full">
              Reset password
            </Button>
          </form>
        )}
      </Card>
    </main>
  );
}

function VerifyEmailBanner({ email }) {
  const [sent, setSent] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);

  async function handleResend() {
    setSending(true);
    setError(null);
    try {
      await resendVerificationEmail();
      setSent(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="mx-auto mt-4 flex max-w-6xl items-center gap-3 px-6">
      <p className="flex flex-1 items-center gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-700 dark:bg-amber-500/10 dark:text-amber-400">
        <Mail className="h-4 w-4 shrink-0" aria-hidden="true" />
        {sent ? `Verification email sent to ${email}.` : error ?? `Verify ${email} to confirm it's really yours.`}
      </p>
      {!sent && (
        <Button variant="secondary" size="sm" onClick={handleResend} loading={sending} className="shrink-0">
          Resend
        </Button>
      )}
    </div>
  );
}

function Dashboard({ user, onLogout }) {
  const [rooms, setRooms] = useState([]);
  const [error, setError] = useState(null);
  const [joinValue, setJoinValue] = useState("");
  const [joinError, setJoinError] = useState(null);
  const [inviteToast, setInviteToast] = useState(null);
  const [editingRoom, setEditingRoom] = useState(null);
  // The cached user object (localStorage, seeded at login/register) can go
  // stale for a session that's been open a while — fetch the current value
  // once rather than risk showing this banner to someone already verified.
  const [emailVerified, setEmailVerified] = useState(user.email_verified ?? true);
  const navigate = useNavigate();
  usePageTitle("Dashboard");

  useEffect(() => {
    if (user.is_guest) return;
    apiFetch("/api/account")
      .then((data) => setEmailVerified(!!data.email_verified))
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function refreshRooms() {
    apiFetch("/api/rooms")
      .then((data) => {
        setRooms(data);
        setError(null);
      })
      .catch((err) => setError(err.message));
  }

  useEffect(refreshRooms, []);

  // Live "you've been invited" push — a plain socket connection that never
  // calls join_room, just sits in this user's personal notification room.
  useEffect(() => {
    const token = getToken();
    if (!token) return undefined;
    const socket = connectSocket(token);
    socket.on("invited", ({ title, hostDisplayName }) => {
      setInviteToast(`${hostDisplayName} invited you to "${title}"`);
      refreshRooms();
      setTimeout(() => setInviteToast(null), 6000);
    });
    socket.connect();
    return () => socket.disconnect();
  }, []);

  async function handleLogout() {
    await logout();
    onLogout();
  }

  async function cancelRoom(room) {
    if (!window.confirm(`Cancel "${room.title}"? This can't be undone.`)) return;
    try {
      await apiFetch(`/api/rooms/${room.id}`, { method: "DELETE" });
      refreshRooms();
    } catch (err) {
      setError(err.message);
    }
  }

  function handleJoinCall(e) {
    e.preventDefault();
    const roomId = extractRoomId(joinValue);
    if (!roomId) {
      setJoinError("That doesn't look like a call link or code.");
      return;
    }
    navigate(`/rooms/${roomId}/lobby`);
  }

  return (
    <main className="min-h-screen bg-ink-50 dark:bg-ink-950">
      <header className="border-b border-ink-100 bg-white dark:border-ink-800 dark:bg-ink-900">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <Logo hindi />
          <div className="flex items-center gap-2">
            <span className="hidden text-sm text-ink-600 dark:text-ink-400 sm:inline">
              Logged in as <span className="font-medium text-ink-800 dark:text-ink-200">{user.display_name}</span>
            </span>
            {!user.is_guest && (
              <Button variant="ghost" size="sm" href="/account">
                <Settings className="h-4 w-4" aria-hidden="true" />
                Account
              </Button>
            )}
            <ThemeToggle />
            <Button variant="ghost" size="sm" onClick={handleLogout}>
              <LogOut className="h-4 w-4" aria-hidden="true" />
              Log out
            </Button>
          </div>
        </div>
      </header>

      {inviteToast && (
        <div className="mx-auto mt-4 flex max-w-6xl items-center gap-2 px-6">
          <p role="status" className="flex flex-1 items-center gap-2 rounded-lg bg-brand-50 px-3 py-2 text-sm text-brand-700 dark:bg-brand-500/10 dark:text-brand-300">
            <Bell className="h-4 w-4 shrink-0" aria-hidden="true" />
            {inviteToast}
          </p>
        </div>
      )}

      {!user.is_guest && !emailVerified && <VerifyEmailBanner email={user.email} />}

      {editingRoom && (
        <EditRoomModal room={editingRoom} onClose={() => setEditingRoom(null)} onSaved={() => { setEditingRoom(null); refreshRooms(); }} />
      )}

      <div className="mx-auto grid max-w-6xl gap-8 px-6 py-10 lg:grid-cols-3">
        <div className="space-y-8 lg:col-span-2">
          <div className="grid items-start gap-6 sm:grid-cols-2">
            <StartCallCard onCreated={refreshRooms} />

            <Card className="p-6">
              <h2 className="text-lg font-semibold text-ink-900 dark:text-white">Join a call</h2>
              <p className="mt-1 text-sm text-ink-600 dark:text-ink-400">
                Paste a link someone shared with you, or enter the call code.
              </p>
              <form onSubmit={handleJoinCall} className="mt-4 flex flex-col gap-3 sm:flex-row">
                <Input
                  required
                  placeholder="Call link or code"
                  className="flex-1"
                  value={joinValue}
                  onChange={(e) => {
                    setJoinValue(e.target.value);
                    setJoinError(null);
                  }}
                  aria-label="Call link or code"
                />
                <Button type="submit" variant="secondary" className="sm:w-auto">
                  <LogIn className="h-4 w-4" aria-hidden="true" />
                  Join
                </Button>
              </form>
              {joinError && <p className="mt-3 text-sm text-rose-600 dark:text-rose-400">{joinError}</p>}
            </Card>
          </div>

          <section>
            <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-ink-600 dark:text-ink-400">
              Your calls
            </h2>

            {error ? (
              <Card className="flex flex-col items-center gap-2 px-6 py-12 text-center">
                <p className="font-medium text-ink-700 dark:text-ink-200">Couldn't load your calls</p>
                <Button variant="secondary" size="sm" className="mt-2" onClick={refreshRooms}>
                  Try again
                </Button>
              </Card>
            ) : rooms.length === 0 ? (
              <Card className="flex flex-col items-center gap-2 px-6 py-12 text-center">
                <span className="flex h-11 w-11 items-center justify-center rounded-full bg-brand-50 text-brand-600 dark:bg-brand-500/10 dark:text-brand-300">
                  <Video className="h-5 w-5" aria-hidden="true" />
                </span>
                <p className="font-medium text-ink-700 dark:text-ink-200">No calls yet</p>
                <p className="text-sm text-ink-600 dark:text-ink-400">Create your first call above to get started.</p>
              </Card>
            ) : (
              <>
                {(() => {
                  const activeRooms = rooms.filter((r) => r.status === "waiting" || r.status === "live");
                  const pastRooms = rooms.filter((r) => r.status === "ended" || r.status === "cancelled");
                  return (
                    <>
                      {activeRooms.length > 0 && (
                        <Card className="divide-y divide-ink-100 overflow-hidden dark:divide-ink-800">
                          {activeRooms.map((room) => (
                            <RoomRow
                              key={room.id}
                              room={room}
                              onEdit={() => setEditingRoom(room)}
                              onCancel={() => cancelRoom(room)}
                            />
                          ))}
                        </Card>
                      )}
                      {pastRooms.length > 0 && (
                        <details className={activeRooms.length > 0 ? "mt-4 group" : "group"}>
                          <summary className="cursor-pointer list-none text-sm font-medium text-ink-600 hover:text-ink-900 dark:text-ink-400 dark:hover:text-white">
                            <span className="inline-flex items-center gap-1.5">
                              <ChevronRight className="h-4 w-4 transition-transform group-open:rotate-90" aria-hidden="true" />
                              Past calls ({pastRooms.length})
                            </span>
                          </summary>
                          <Card className="mt-3 divide-y divide-ink-100 overflow-hidden dark:divide-ink-800">
                            {pastRooms.map((room) => (
                              <RoomRow key={room.id} room={room} />
                            ))}
                          </Card>
                        </details>
                      )}
                    </>
                  );
                })()}
              </>
            )}
          </section>
        </div>

        <UpcomingCalls rooms={rooms} />
      </div>
    </main>
  );
}

function RoomRow({ room, onEdit, onCancel }) {
  return (
    <div className="flex items-center justify-between gap-4 px-5 py-4 transition-colors hover:bg-ink-50 dark:hover:bg-ink-800">
      <Link
        to={room.status === "ended" ? `/rooms/${room.id}/transcript` : `/rooms/${room.id}/lobby`}
        className="flex min-w-0 flex-1 items-center gap-3"
      >
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-ink-100 text-ink-600 dark:bg-ink-800 dark:text-ink-400">
          <Video className="h-4 w-4" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <span className="block truncate font-medium text-ink-800 dark:text-ink-100">{room.title}</span>
          <span className="block text-xs text-ink-600 dark:text-ink-400">
            {hostLabel(room)}
            {room.scheduled_for && ` · ${formatWithZone(room.scheduled_for)}`}
          </span>
        </div>
      </Link>
      <div className="flex shrink-0 items-center gap-2">
        <Badge status={room.status}>{ROOM_STATUS_LABELS[room.status] ?? room.status}</Badge>
        {room.is_host && room.status === "waiting" && (
          <>
            <button
              type="button"
              onClick={onEdit}
              aria-label={`Edit ${room.title}`}
              title="Edit"
              className="rounded-full p-1.5 text-ink-600 hover:bg-ink-100 hover:text-ink-700 dark:text-ink-400 dark:hover:bg-ink-700 dark:hover:text-white"
            >
              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={onCancel}
              aria-label={`Cancel ${room.title}`}
              title="Cancel"
              className="rounded-full p-1.5 text-ink-600 hover:bg-rose-50 hover:text-rose-600 dark:text-ink-400 dark:hover:bg-rose-500/10 dark:hover:text-rose-400"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </>
        )}
        <CopyLinkButton
          link={`${window.location.origin}/rooms/${room.id}/lobby`}
          iconClassName="h-3.5 w-3.5"
          className="rounded-full p-1.5 text-ink-600 hover:bg-ink-100 hover:text-ink-700 dark:text-ink-400 dark:hover:bg-ink-700 dark:hover:text-white"
        />
      </div>
    </div>
  );
}

function UpcomingCalls({ rooms }) {
  const upcoming = rooms
    .filter((room) => room.scheduled_for && room.status !== "ended" && new Date(room.scheduled_for) > new Date())
    .sort((a, b) => new Date(a.scheduled_for) - new Date(b.scheduled_for));

  return (
    <aside className="lg:col-span-1">
      <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-ink-600 dark:text-ink-400">Upcoming</h2>
      {upcoming.length === 0 ? (
        <Card className="flex flex-col items-center gap-2 px-5 py-8 text-center">
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-accent-50 text-accent-600 dark:bg-accent-500/10 dark:text-accent-400">
            <CalendarClock className="h-4.5 w-4.5" aria-hidden="true" />
          </span>
          <p className="text-sm font-medium text-ink-700 dark:text-ink-200">No scheduled calls</p>
          <p className="text-xs text-ink-600 dark:text-ink-400">Schedule one from "Start a call".</p>
        </Card>
      ) : (
        <div className="space-y-3">
          {upcoming.map((room) => (
            <Card key={room.id} className="p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate font-medium text-ink-800 dark:text-ink-100">{room.title}</p>
                  <p className="mt-0.5 flex items-center gap-1.5 text-xs text-ink-600 dark:text-ink-400">
                    <CalendarClock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    {formatWithZone(room.scheduled_for)}
                  </p>
                  <p className="mt-0.5 text-xs text-ink-600 dark:text-ink-400">
                    {hostLabel(room)}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      downloadIcs({
                        title: room.title,
                        start: room.scheduled_for,
                        url: `${window.location.origin}/rooms/${room.id}/lobby`,
                      })
                    }
                    aria-label={`Add ${room.title} to your calendar`}
                    title="Add to calendar"
                    className="rounded-full p-1.5 text-ink-600 hover:bg-ink-100 hover:text-ink-700 dark:text-ink-400 dark:hover:bg-ink-700 dark:hover:text-white"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                  <CopyLinkButton
                    link={`${window.location.origin}/rooms/${room.id}/lobby`}
                    iconClassName="h-3.5 w-3.5"
                    className="rounded-full p-1.5 text-ink-600 hover:bg-ink-100 hover:text-ink-700 dark:text-ink-400 dark:hover:bg-ink-700 dark:hover:text-white"
                  />
                </div>
              </div>
              <Link
                to={`/rooms/${room.id}/lobby`}
                className="mt-3 block rounded-lg bg-ink-100 py-1.5 text-center text-sm font-medium text-ink-700 hover:bg-ink-200 dark:bg-ink-800 dark:text-ink-200 dark:hover:bg-ink-700"
              >
                Join
              </Link>
            </Card>
          ))}
        </div>
      )}
    </aside>
  );
}

function toDateInputValue(iso) {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function toTimeInputValue(iso) {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function EditRoomModal({ room, onClose, onSaved }) {
  const [title, setTitle] = useState(room.title);
  const [scheduledDate, setScheduledDate] = useState(room.scheduled_for ? toDateInputValue(room.scheduled_for) : "");
  const [scheduledTime, setScheduledTime] = useState(room.scheduled_for ? toTimeInputValue(room.scheduled_for) : "");
  const [requireAdmission, setRequireAdmission] = useState(room.require_admission);
  const [saveTranscript, setSaveTranscript] = useState(room.save_transcript);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  async function handleSubmit(e) {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const scheduledFor =
        scheduledDate && scheduledTime ? new Date(`${scheduledDate}T${scheduledTime}`).toISOString() : null;
      await apiFetch(`/api/rooms/${room.id}`, {
        method: "PATCH",
        body: JSON.stringify({ title, scheduledFor, requireAdmission, saveTranscript }),
      });
      onSaved();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  const today = toDateInputValue(new Date().toISOString());

  return (
    <Modal onClose={onClose} labelledBy="edit-call-title" className="w-full max-w-sm">
      <Card className="p-6">
        <h2 id="edit-call-title" className="font-semibold text-ink-900 dark:text-white">
          Edit call
        </h2>
        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          <Input label="Call name" required value={title} onChange={(e) => setTitle(e.target.value)} />
          <Input
            label="Date"
            type="date"
            min={today}
            value={scheduledDate}
            onChange={(e) => setScheduledDate(e.target.value)}
          />
          <Input label="Time" type="time" value={scheduledTime} onChange={(e) => setScheduledTime(e.target.value)} />
          <div className="rounded-lg border border-ink-200 px-3 py-2 dark:border-ink-700">
            <label className="flex items-center justify-between text-sm">
              <span className="text-ink-600 dark:text-ink-300">Guests wait in a lobby until I let them in</span>
              <button
                type="button"
                role="switch"
                aria-checked={requireAdmission}
                onClick={() => setRequireAdmission((v) => !v)}
                className={`h-5 w-9 shrink-0 rounded-full transition-colors ${
                  requireAdmission ? "bg-brand-600" : "bg-ink-200 dark:bg-ink-700"
                }`}
              >
                <span
                  className={`block h-4 w-4 translate-x-0.5 rounded-full bg-white transition-transform ${
                    requireAdmission ? "translate-x-[1.125rem]" : ""
                  }`}
                />
              </button>
            </label>
            <p className="mt-1 text-xs text-ink-600 dark:text-ink-400">Invited people skip the lobby</p>
          </div>
          <div className="rounded-lg border border-ink-200 px-3 py-2 dark:border-ink-700">
            <label className="flex items-center justify-between text-sm">
              <span className="text-ink-600 dark:text-ink-300">Save captions &amp; transcript after the call</span>
              <button
                type="button"
                role="switch"
                aria-checked={saveTranscript}
                onClick={() => setSaveTranscript((v) => !v)}
                className={`h-5 w-9 shrink-0 rounded-full transition-colors ${
                  saveTranscript ? "bg-brand-600" : "bg-ink-200 dark:bg-ink-700"
                }`}
              >
                <span
                  className={`block h-4 w-4 translate-x-0.5 rounded-full bg-white transition-transform ${
                    saveTranscript ? "translate-x-[1.125rem]" : ""
                  }`}
                />
              </button>
            </label>
            <p className="mt-1 text-xs text-ink-600 dark:text-ink-400">
              {saveTranscript
                ? "Captions and chat are saved for the transcript and summary, auto-deleted after 30 days."
                : "Captions are shown live only during the call and nothing is saved."}
            </p>
          </div>
          {error && <p className="text-sm text-rose-600 dark:text-rose-400">{error}</p>}
          <div className="flex gap-3 pt-1">
            <Button type="button" variant="secondary" className="flex-1" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={saving} className="flex-1">
              Save
            </Button>
          </div>
        </form>
      </Card>
    </Modal>
  );
}

function StartCallCard({ onCreated }) {
  const [title, setTitle] = useState("");
  const [scheduleMode, setScheduleMode] = useState("now"); // "now" | "later"
  const [scheduledDate, setScheduledDate] = useState("");
  const [scheduledTime, setScheduledTime] = useState("");
  const [requireAdmission, setRequireAdmission] = useState(true);
  const [saveTranscript, setSaveTranscript] = useState(true);
  const [error, setError] = useState(null);
  const [creating, setCreating] = useState(false);
  const [createdRoom, setCreatedRoom] = useState(null);
  const [participants, setParticipants] = useState([]);
  const [invited, setInvited] = useState([]);

  async function handleCreateCall(e) {
    e.preventDefault();
    if (!title.trim()) return;
    if (scheduleMode === "later" && (!scheduledDate || !scheduledTime)) {
      setError("Pick a date and a time, or switch to Start now.");
      return;
    }
    setError(null);
    setCreating(true);
    try {
      const scheduledFor =
        scheduleMode === "later" ? new Date(`${scheduledDate}T${scheduledTime}`).toISOString() : null;
      const room = await apiFetch("/api/rooms", {
        method: "POST",
        body: JSON.stringify({
          title,
          scheduledFor,
          requireAdmission,
          saveTranscript,
          participantIds: participants.filter((p) => p.kind === "user").map((p) => p.id),
          inviteEmails: participants.filter((p) => p.kind === "email").map((p) => p.email),
        }),
      });
      setCreatedRoom(room);
      setInvited(participants);
      setTitle("");
      setScheduleMode("now");
      setScheduledDate("");
      setScheduledTime("");
      setParticipants([]);
      onCreated?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setCreating(false);
    }
  }

  if (createdRoom) {
    return (
      <Card className="p-6">
        <h2 className="text-lg font-semibold text-ink-900 dark:text-white">
          {createdRoom.scheduled_for ? "Call scheduled" : "Call ready"}
        </h2>
        <p className="mt-1 text-sm text-ink-600 dark:text-ink-400">
          Share this link with everyone joining "{createdRoom.title}".
        </p>
        <div className="mt-4 flex items-center gap-2 rounded-lg border border-ink-200 bg-ink-50 px-3 py-2 dark:border-ink-700 dark:bg-ink-950">
          <span className="flex-1 truncate text-sm text-ink-700 dark:text-ink-200">
            {`${window.location.origin}/rooms/${createdRoom.id}/lobby`}
          </span>
          <CopyLinkButton
            link={`${window.location.origin}/rooms/${createdRoom.id}/lobby`}
            className="shrink-0 text-ink-600 hover:text-brand-600 dark:text-ink-400 dark:hover:text-brand-400"
          />
        </div>
        {createdRoom.scheduled_for && (
          <p className="mt-2 text-xs text-ink-600 dark:text-ink-400">
            Scheduled for{" "}
            {formatWithZone(createdRoom.scheduled_for)}
          </p>
        )}
        {invited.length > 0 && (
          <p className="mt-2 text-xs text-ink-600 dark:text-ink-400">
            Invited: {invited.map((p) => (p.kind === "user" ? p.display_name : p.email)).join(", ")}
          </p>
        )}
        <div className="mt-4 flex gap-3">
          <Button variant="secondary" className="flex-1" onClick={() => setCreatedRoom(null)}>
            Create another
          </Button>
          <Button className="flex-1" href={`/rooms/${createdRoom.id}/lobby`}>
            {createdRoom.scheduled_for ? "Open call" : "Join now"}
          </Button>
        </div>
      </Card>
    );
  }

  return (
    <Card className="p-6">
      <h1 className="text-lg font-semibold text-ink-900 dark:text-white">Start a call</h1>
      <p className="mt-1 text-sm text-ink-600 dark:text-ink-400">
        Give it a name — you'll get a link to share with everyone joining.
      </p>
      <form onSubmit={handleCreateCall} className="mt-4 space-y-3">
        <Input
          label="Call name"
          required
          placeholder="e.g. Weekly team sync"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />

        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setScheduleMode("now")}
            className={`flex-1 rounded-lg border px-3 py-2 text-sm font-medium transition-colors ${
              scheduleMode === "now"
                ? "border-brand-600 bg-brand-50 text-brand-700 dark:border-brand-500 dark:bg-brand-500/10 dark:text-brand-300"
                : "border-ink-200 text-ink-600 hover:border-ink-300 dark:border-ink-700 dark:text-ink-400"
            }`}
          >
            Start now
          </button>
          <button
            type="button"
            onClick={() => setScheduleMode("later")}
            className={`flex-1 rounded-lg border px-3 py-2 text-sm font-medium transition-colors ${
              scheduleMode === "later"
                ? "border-brand-600 bg-brand-50 text-brand-700 dark:border-brand-500 dark:bg-brand-500/10 dark:text-brand-300"
                : "border-ink-200 text-ink-600 hover:border-ink-300 dark:border-ink-700 dark:text-ink-400"
            }`}
          >
            Schedule for later
          </button>
        </div>

        {scheduleMode === "later" && (
          <div className="space-y-3">
            <Input
              label="Date"
              type="date"
              required
              min={new Date().toISOString().slice(0, 10)}
              value={scheduledDate}
              onChange={(e) => setScheduledDate(e.target.value)}
            />
            <Input
              label="Time"
              type="time"
              required
              value={scheduledTime}
              onChange={(e) => setScheduledTime(e.target.value)}
            />
          </div>
        )}

        <ParticipantPicker selected={participants} onChange={setParticipants} />

        <div className="rounded-lg border border-ink-200 px-3 py-2 dark:border-ink-700">
          <label className="flex items-center justify-between text-sm">
            <span className="text-ink-600 dark:text-ink-300">Guests wait in a lobby until I let them in</span>
            <button
              type="button"
              role="switch"
              aria-checked={requireAdmission}
              onClick={() => setRequireAdmission((v) => !v)}
              className={`h-5 w-9 shrink-0 rounded-full transition-colors ${
                requireAdmission ? "bg-brand-600" : "bg-ink-200 dark:bg-ink-700"
              }`}
            >
              <span
                className={`block h-4 w-4 translate-x-0.5 rounded-full bg-white transition-transform ${
                  requireAdmission ? "translate-x-[1.125rem]" : ""
                }`}
              />
            </button>
          </label>
          <p className="mt-1 text-xs text-ink-600 dark:text-ink-400">Invited people skip the lobby</p>
        </div>

        <div className="rounded-lg border border-ink-200 px-3 py-2 dark:border-ink-700">
          <label className="flex items-center justify-between text-sm">
            <span className="text-ink-600 dark:text-ink-300">Save captions &amp; transcript after the call</span>
            <button
              type="button"
              role="switch"
              aria-checked={saveTranscript}
              onClick={() => setSaveTranscript((v) => !v)}
              className={`h-5 w-9 shrink-0 rounded-full transition-colors ${
                saveTranscript ? "bg-brand-600" : "bg-ink-200 dark:bg-ink-700"
              }`}
            >
              <span
                className={`block h-4 w-4 translate-x-0.5 rounded-full bg-white transition-transform ${
                  saveTranscript ? "translate-x-[1.125rem]" : ""
                }`}
              />
            </button>
          </label>
          <p className="mt-1 text-xs text-ink-600 dark:text-ink-400">
            {saveTranscript
              ? "Captions and chat are saved for the transcript and summary, auto-deleted after 30 days."
              : "Captions are shown live only during the call and nothing is saved."}
          </p>
        </div>

        <Button type="submit" loading={creating} className="w-full">
          <Plus className="h-4 w-4" aria-hidden="true" />
          {scheduleMode === "later" ? "Schedule call" : "Create call"}
        </Button>
      </form>
      {error && <p className="mt-3 text-sm text-rose-600 dark:text-rose-400">{error}</p>}
    </Card>
  );
}
