import { useEffect, useState } from "react";
import { useNavigate, Link } from "react-router-dom";
import { ArrowLeft, Save, KeyRound, Eye, EyeOff, Lock } from "lucide-react";
import { apiFetch } from "../lib/api.js";
import { getToken, getUser } from "../lib/auth.js";
import { usePageTitle } from "../lib/usePageTitle.js";
import Card from "../components/ui/Card.jsx";
import Button from "../components/ui/Button.jsx";
import Input from "../components/ui/Input.jsx";
import Select from "../components/ui/Select.jsx";
import Logo from "../components/Logo.jsx";
import ThemeToggle from "../components/ThemeToggle.jsx";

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
              You're signed in as a guest, so there's no account to manage. Register for a full account to save
              your preferences.
            </p>
          </Card>
        ) : (
          <>
            <ProfileCard />
            <PasswordCard />
          </>
        )}
      </div>
    </main>
  );
}

function ProfileCard() {
  const [loading, setLoading] = useState(true);
  const [displayName, setDisplayName] = useState("");
  const [spokenLanguage, setSpokenLanguage] = useState("en");
  const [captionLanguage, setCaptionLanguage] = useState("en");
  const [captionsEnabled, setCaptionsEnabled] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    apiFetch("/api/account")
      .then((data) => {
        setDisplayName(data.display_name ?? "");
        setSpokenLanguage(data.spoken_language ?? "en");
        setCaptionLanguage(data.caption_settings?.language ?? data.spoken_language ?? "en");
        setCaptionsEnabled(data.caption_settings?.enabled ?? true);
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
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
          captionSettings: { language: captionLanguage, enabled: captionsEnabled },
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
        <p className="text-sm text-ink-500 dark:text-ink-400">Loading…</p>
      </Card>
    );
  }

  return (
    <Card className="p-6">
      <h2 className="font-semibold text-ink-900 dark:text-white">Profile</h2>
      <form onSubmit={handleSubmit} className="mt-4 space-y-4">
        <Input label="Display name" required value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
        <Select label="Spoken language" value={spokenLanguage} onChange={(e) => setSpokenLanguage(e.target.value)}>
          <option value="en">English</option>
          <option value="hi">Hindi</option>
        </Select>
        <Select label="Caption language" value={captionLanguage} onChange={(e) => setCaptionLanguage(e.target.value)}>
          <option value="en">English</option>
          <option value="hi">Hindi</option>
        </Select>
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

        {error && <p className="text-sm text-rose-600 dark:text-rose-400">{error}</p>}
        {saved && <p className="text-sm text-emerald-600 dark:text-emerald-400">Saved.</p>}

        <Button type="submit" loading={saving}>
          <Save className="h-4 w-4" aria-hidden="true" />
          Save changes
        </Button>
      </form>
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
      await apiFetch("/api/account/change-password", {
        method: "POST",
        body: JSON.stringify({ currentPassword, newPassword }),
      });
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
      className="text-ink-400 hover:text-ink-600 dark:hover:text-ink-200"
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
        {saved && <p className="text-sm text-emerald-600 dark:text-emerald-400">Password changed.</p>}

        <Button type="submit" loading={saving}>
          Change password
        </Button>
      </form>
    </Card>
  );
}
