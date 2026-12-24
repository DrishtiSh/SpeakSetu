import { useEffect, useState } from "react";
import { useNavigate, useSearchParams, Link } from "react-router-dom";
import { ArrowLeft, Save, KeyRound, Eye, EyeOff, Lock, CalendarDays, Link2 } from "lucide-react";
import { apiFetch } from "../lib/api.js";
import { getToken, getUser, setToken, beginOauthFlow } from "../lib/auth.js";
import { usePageTitle } from "../lib/usePageTitle.js";
import Card from "../components/ui/Card.jsx";
import Button from "../components/ui/Button.jsx";
import Input from "../components/ui/Input.jsx";
import Select from "../components/ui/Select.jsx";
import Logo from "../components/Logo.jsx";
import ThemeToggle from "../components/ThemeToggle.jsx";
import { GoogleIcon, MicrosoftIcon } from "../components/BrandIcons.jsx";
import { useOauthProviders } from "../lib/useOauthProviders.js";

export default function Account() {
  const navigate = useNavigate();
  const user = getUser();
  usePageTitle("Account settings");

  useEffect(() => {
    if (!getToken()) navigate("/");
  }, [navigate]);

  if (!user) return null;

  return (
    <main className="min-h-screen bg-ink-50 dark:bg-ink-950">
      <header className="border-b border-ink-100 bg-white dark:border-ink-800 dark:bg-ink-900">
        <div className="mx-auto flex max-w-2xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-4">
            <Link
              to="/"
              className="inline-flex items-center gap-1.5 text-sm font-medium text-ink-600 hover:text-brand-700 dark:text-ink-400 dark:hover:text-brand-400"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Back
            </Link>
            <Logo hindi className="hidden sm:flex" />
          </div>
          <ThemeToggle />
        </div>
      </header>

      <div className="mx-auto max-w-2xl space-y-6 px-6 py-10">
        <h1 className="text-xl font-semibold text-ink-900 dark:text-white">Account settings</h1>
        {user.is_guest ? (
          <Card className="p-6">
            <p className="text-sm text-ink-600 dark:text-ink-400">
              You joined as a guest, so there's no account to manage. Create an account to save your settings.
            </p>
          </Card>
        ) : (
          <>
            <ProfileCard />
            <LinkedAccountsCard />
            <CalendarCard />
            <PasswordCard />
          </>
        )}
      </div>
    </main>
  );
}

function ProfileCard() {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [displayName, setDisplayName] = useState("");
  const [spokenLanguage, setSpokenLanguage] = useState("en");
  const [captionsEnabled, setCaptionsEnabled] = useState(true);
  const [captionTextSize, setCaptionTextSize] = useState("md");
  const [captionScript, setCaptionScript] = useState("devanagari");
  const [captionHighContrast, setCaptionHighContrast] = useState(false);
  const [captionPosition, setCaptionPosition] = useState("bottom");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(false);

  function load() {
    setLoading(true);
    setLoadError(false);
    apiFetch("/api/account")
      .then((data) => {
        setDisplayName(data.display_name ?? "");
        setSpokenLanguage(data.spoken_language ?? "en");
        setCaptionsEnabled(data.caption_settings?.enabled ?? true);
        setCaptionTextSize(data.caption_settings?.textSize ?? "md");
        setCaptionScript(data.caption_settings?.script ?? "devanagari");
        setCaptionHighContrast(data.caption_settings?.highContrast ?? false);
        setCaptionPosition(data.caption_settings?.position ?? "bottom");
      })
      .catch(() => setLoadError(true))
      .finally(() => setLoading(false));
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleSubmit(e) {
    e.preventDefault();
    setError(null);
    setSaved(false);
    setSaving(true);
    try {
      const updated = await apiFetch("/api/account", {
        method: "PATCH",
        body: JSON.stringify({
          displayName,
          spokenLanguage,
          captionSettings: {
            enabled: captionsEnabled,
            textSize: captionTextSize,
            script: captionScript,
            highContrast: captionHighContrast,
            position: captionPosition,
          },
        }),
      });
      const stored = getUser();
      if (stored) {
        localStorage.setItem(
          "user",
          JSON.stringify({ ...stored, display_name: updated.display_name, spoken_language: updated.spoken_language })
        );
      }
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <Card className="p-6">
        <p className="text-sm text-ink-600 dark:text-ink-400">Loading…</p>
      </Card>
    );
  }

  if (loadError) {
    return (
      <Card className="flex flex-col items-center gap-2 px-6 py-12 text-center">
        <p className="font-medium text-ink-700 dark:text-ink-200">Couldn't load your settings</p>
        <Button variant="secondary" size="sm" className="mt-2" onClick={load}>
          Try again
        </Button>
      </Card>
    );
  }

  return (
    <Card className="p-6">
      <h2 className="font-semibold text-ink-900 dark:text-white">Profile</h2>
      <form onSubmit={handleSubmit} className="mt-4 space-y-4">
        <Input label="Your name" required value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
        <Select label="Language you speak on calls" value={spokenLanguage} onChange={(e) => setSpokenLanguage(e.target.value)}>
          <option value="en">English</option>
          <option value="hi">Hindi</option>
          <option value="hinglish">Hinglish</option>
        </Select>
        <div>
          <Select
            label="Script for Hindi/Hinglish captions"
            value={captionScript}
            onChange={(e) => setCaptionScript(e.target.value)}
          >
            <option value="devanagari">Devanagari (देवनागरी)</option>
            <option value="latin">Latin (romanized)</option>
          </Select>
          <p className="mt-1.5 text-xs text-ink-600 dark:text-ink-400">
            Applies to any Hindi/Hinglish caption you read in a call, whoever's speaking — romanization is approximate.
          </p>
        </div>
        <label className="flex items-center justify-between rounded-lg border border-ink-200 px-3 py-2 text-sm dark:border-ink-700">
          <span className="text-ink-600 dark:text-ink-300">Show live captions during calls</span>
          <button
            type="button"
            role="switch"
            aria-checked={captionsEnabled}
            onClick={() => setCaptionsEnabled((v) => !v)}
            className={`h-5 w-9 shrink-0 rounded-full transition-colors ${
              captionsEnabled ? "bg-brand-600" : "bg-ink-200 dark:bg-ink-700"
            }`}
          >
            <span
              className={`block h-4 w-4 translate-x-0.5 rounded-full bg-white transition-transform ${
                captionsEnabled ? "translate-x-[1.125rem]" : ""
              }`}
            />
          </button>
        </label>
        <div>
          <p className="mb-1.5 text-sm text-ink-600 dark:text-ink-300">Caption text size</p>
          <div className="flex gap-1.5">
            {[
              { value: "sm", label: "Small" },
              { value: "md", label: "Medium" },
              { value: "lg", label: "Large" },
            ].map(({ value, label }) => (
              <button
                key={value}
                type="button"
                aria-pressed={captionTextSize === value}
                onClick={() => setCaptionTextSize(value)}
                className={`flex-1 rounded-lg border px-2 py-1.5 text-sm font-medium transition-colors ${
                  captionTextSize === value
                    ? "border-brand-600 bg-brand-600 text-white"
                    : "border-ink-200 text-ink-600 hover:bg-ink-50 dark:border-ink-700 dark:text-ink-300 dark:hover:bg-ink-800"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <div>
          <p className="mb-1.5 text-sm text-ink-600 dark:text-ink-300">Caption placement</p>
          <div className="flex gap-1.5">
            {[
              { value: "bottom", label: "Bottom" },
              { value: "top", label: "Top" },
            ].map(({ value, label }) => (
              <button
                key={value}
                type="button"
                aria-pressed={captionPosition === value}
                onClick={() => setCaptionPosition(value)}
                className={`flex-1 rounded-lg border px-2 py-1.5 text-sm font-medium transition-colors ${
                  captionPosition === value
                    ? "border-brand-600 bg-brand-600 text-white"
                    : "border-ink-200 text-ink-600 hover:bg-ink-50 dark:border-ink-700 dark:text-ink-300 dark:hover:bg-ink-800"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <label className="flex items-center justify-between rounded-lg border border-ink-200 px-3 py-2 text-sm dark:border-ink-700">
          <span className="text-ink-600 dark:text-ink-300">High-contrast captions</span>
          <button
            type="button"
            role="switch"
            aria-checked={captionHighContrast}
            onClick={() => setCaptionHighContrast((v) => !v)}
            className={`h-5 w-9 shrink-0 rounded-full transition-colors ${
              captionHighContrast ? "bg-brand-600" : "bg-ink-200 dark:bg-ink-700"
            }`}
          >
            <span
              className={`block h-4 w-4 translate-x-0.5 rounded-full bg-white transition-transform ${
                captionHighContrast ? "translate-x-[1.125rem]" : ""
              }`}
            />
          </button>
        </label>
        <p className="text-xs text-ink-500 dark:text-ink-400">
          Captions are auto-generated and may contain errors, especially with background noise or multiple people
          talking at once.
        </p>

        {error && <p className="text-sm text-rose-600 dark:text-rose-400">{error}</p>}
        {saved && <p className="text-sm text-emerald-700 dark:text-emerald-400">Saved.</p>}

        <Button type="submit" loading={saving}>
          <Save className="h-4 w-4" aria-hidden="true" />
          Save changes
        </Button>
      </form>
    </Card>
  );
}

const LOGIN_PROVIDERS = [
  { id: "google", label: "Google", Icon: GoogleIcon },
  { id: "microsoft", label: "Microsoft", Icon: MicrosoftIcon },
];

// The manual, explicit way to attach a Google/Microsoft identity to this
// account (lib/auth.js's beginOauthFlow + api/src/routes/auth.js's
// POST /:provider/begin and handleLinkIdentityCallback) — the safe
// alternative to the backend's automatic link-by-email on a fresh login,
// which it refuses for Microsoft (and for an unverified Google email)
// specifically to avoid an account-takeover vector ("nOAuth").
function LinkedAccountsCard() {
  const oauthProviders = useOauthProviders();
  const availableProviders = LOGIN_PROVIDERS.filter(({ id }) => oauthProviders[id]);
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [linked, setLinked] = useState([]);
  const [loading, setLoading] = useState(true);
  const [linkingProvider, setLinkingProvider] = useState(null);
  const [error, setError] = useState(null);

  function refresh() {
    return apiFetch("/api/account/identities")
      .then((d) => setLinked(d.linked))
      .catch(() => {});
  }

  useEffect(() => {
    refresh().finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (params.get("linked")) refresh();
    if (params.get("linkError")) setError("Couldn't link that account. Try again.");
    if (params.get("linked") || params.get("linkError")) {
      navigate("/account", { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function link(provider) {
    setError(null);
    setLinkingProvider(provider);
    beginOauthFlow(provider, "link_identity");
  }

  // Nothing set up on the server for this card -- hide it rather than show
  // buttons that can only lead to an error.
  if (availableProviders.length === 0) return null;

  return (
    <Card className="p-6">
      <h2 className="flex items-center gap-2 text-base font-semibold text-ink-900 dark:text-white">
        <Link2 className="h-4 w-4" aria-hidden="true" />
        Linked accounts
      </h2>
      <p className="mt-1 text-sm text-ink-600 dark:text-ink-400">
        Link Google or Microsoft so you can log in with it next time.
      </p>
      {error && <p className="mt-3 text-sm text-rose-600 dark:text-rose-400">{error}</p>}
      {!loading && (
        <div className="mt-4 space-y-2.5">
          {availableProviders.map(({ id, label, Icon }) => (
            <div
              key={id}
              className="flex items-center justify-between rounded-lg border border-ink-200 px-3 py-2.5 dark:border-ink-700"
            >
              <span className="flex items-center gap-2 text-sm font-medium text-ink-800 dark:text-ink-100">
                <Icon className="h-4 w-4 shrink-0" />
                {label}
              </span>
              {linked.includes(id) ? (
                <span className="text-sm text-ink-600 dark:text-ink-400">Linked</span>
              ) : (
                <Button variant="secondary" size="sm" loading={linkingProvider === id} onClick={() => link(id)}>
                  Link
                </Button>
              )}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

const CALENDAR_PROVIDERS = [
  { id: "google", label: "Google Calendar", Icon: GoogleIcon },
  { id: "microsoft", label: "Outlook Calendar", Icon: MicrosoftIcon },
];

// Connecting submits a hidden form straight to POST /api/auth/:provider/begin
// with this browser's own login token (lib/auth.js's beginOauthFlow) — see
// that route's comment in api/src/routes/auth.js for why it has to be a
// real form POST and not a fetch-then-navigate through a URL.
function CalendarCard() {
  const oauthProviders = useOauthProviders();
  const availableProviders = CALENDAR_PROVIDERS.filter(({ id }) => oauthProviders[id]);
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [connected, setConnected] = useState([]);
  const [loading, setLoading] = useState(true);
  const [connectingProvider, setConnectingProvider] = useState(null);
  const [error, setError] = useState(null);

  function refresh() {
    return apiFetch("/api/account/calendar")
      .then((d) => setConnected(d.connected))
      .catch(() => {});
  }

  useEffect(() => {
    refresh().finally(() => setLoading(false));
  }, []);

  // Lands here once after the connect round trip — refresh status (the
  // redirect already proves success) and scrub the query param either way.
  useEffect(() => {
    if (params.get("calendarConnected")) refresh();
    if (params.get("calendarError")) setError("Couldn't connect your calendar. Try again.");
    if (params.get("calendarConnected") || params.get("calendarError")) {
      navigate("/account", { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function connect(provider) {
    setError(null);
    setConnectingProvider(provider);
    beginOauthFlow(provider, "calendar_connect");
  }

  async function disconnect(provider) {
    await apiFetch(`/api/account/calendar/${provider}/disconnect`, { method: "POST" });
    setConnected((c) => c.filter((p) => p !== provider));
  }

  // Nothing set up on the server for this card -- hide it rather than show
  // buttons that can only lead to an error.
  if (availableProviders.length === 0) return null;

  return (
    <Card className="p-6">
      <h2 className="flex items-center gap-2 text-base font-semibold text-ink-900 dark:text-white">
        <CalendarDays className="h-4 w-4" aria-hidden="true" />
        Calendar
      </h2>
      <p className="mt-1 text-sm text-ink-600 dark:text-ink-400">
        Connect a calendar so people you invite also get the call as a real calendar event, not just an email.
      </p>
      {error && <p className="mt-3 text-sm text-rose-600 dark:text-rose-400">{error}</p>}
      {!loading && (
        <div className="mt-4 space-y-2.5">
          {availableProviders.map(({ id, label, Icon }) => (
            <div
              key={id}
              className="flex items-center justify-between rounded-lg border border-ink-200 px-3 py-2.5 dark:border-ink-700"
            >
              <span className="flex items-center gap-2 text-sm font-medium text-ink-800 dark:text-ink-100">
                <Icon className="h-4 w-4 shrink-0" />
                {label}
              </span>
              {connected.includes(id) ? (
                <Button variant="secondary" size="sm" onClick={() => disconnect(id)}>
                  Disconnect
                </Button>
              ) : (
                <Button
                  variant="secondary"
                  size="sm"
                  loading={connectingProvider === id}
                  onClick={() => connect(id)}
                >
                  Connect
                </Button>
              )}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

function PasswordCard() {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError(null);
    setSaved(false);
    if (newPassword !== confirmPassword) {
      setError("Those passwords don't match.");
      return;
    }
    setSaving(true);
    try {
      const data = await apiFetch("/api/account/change-password", {
        method: "POST",
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      if (data?.token) setToken(data.token);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  const toggle = (
    <button
      type="button"
      tabIndex={-1}
      onClick={() => setShowPassword((v) => !v)}
      className="text-ink-600 hover:text-ink-700 dark:text-ink-400 dark:hover:text-ink-200"
      aria-label={showPassword ? "Hide passwords" : "Show passwords"}
    >
      {showPassword ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
    </button>
  );

  return (
    <Card className="p-6">
      <h2 className="font-semibold text-ink-900 dark:text-white">Change password</h2>
      <form onSubmit={handleSubmit} className="mt-4 space-y-4">
        <Input
          label="Current password"
          type={showPassword ? "text" : "password"}
          autoComplete="current-password"
          required
          icon={Lock}
          trailing={toggle}
          value={currentPassword}
          onChange={(e) => setCurrentPassword(e.target.value)}
        />
        <Input
          label="New password"
          type={showPassword ? "text" : "password"}
          autoComplete="new-password"
          required
          icon={KeyRound}
          trailing={toggle}
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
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
        {saved && <p className="text-sm text-emerald-700 dark:text-emerald-400">Password changed.</p>}

        <Button type="submit" loading={saving}>
          Change password
        </Button>
      </form>
    </Card>
  );
}
