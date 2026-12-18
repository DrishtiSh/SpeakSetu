import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Captions,
  MessageSquareText,
  FileText,
  Keyboard,
  Mic,
  Video,
  PhoneOff,
  Volume2,
  CheckCircle2,
  GitBranch,
  Globe2,
  ArrowRight,
  Menu,
  X,
} from "lucide-react";
import Button from "../components/ui/Button.jsx";
import Input from "../components/ui/Input.jsx";
import Logo from "../components/Logo.jsx";
import ThemeToggle from "../components/ThemeToggle.jsx";
import { extractRoomId } from "../lib/rooms.js";

const NAV_LINKS = [
  { href: "#features", label: "Features" },
  { href: "#how-it-works", label: "How it works" },
];

const TRUST_ITEMS = [
  { icon: GitBranch, label: "Open source · self-hostable" },
  { icon: Globe2, label: "English, Hindi & Hinglish" },
  { icon: CheckCircle2, label: "WCAG 2.1 AA target" },
];

const ACCENTS = {
  brand: "bg-brand-50 text-brand-600 dark:bg-brand-500/10 dark:text-brand-300",
  accent: "bg-accent-50 text-accent-600 dark:bg-accent-500/10 dark:text-accent-400",
};

const FEATURES = [
  {
    icon: Captions,
    accent: "brand",
    title: "Live captions, both languages",
    body: "Draft words appear in grey as people speak and turn solid white once final — in English or Hindi, under every video tile.",
  },
  {
    icon: MessageSquareText,
    accent: "accent",
    title: "Typing talks back",
    body: "Anyone who can't or doesn't want to speak types instead — the app reads it aloud to the room, so the call works both ways.",
  },
  {
    icon: FileText,
    accent: "brand",
    title: "Transcript + AI summary",
    body: "Every call ends with a searchable, who-said-what transcript and a short Gemini summary of decisions and action items.",
  },
  {
    icon: Keyboard,
    accent: "accent",
    title: "Built to be accessible",
    body: "Fully usable with a keyboard and a screen reader, with high-contrast captions and adjustable text size.",
  },
];

const STEPS = [
  { n: "01", title: "Create a call", body: "Sign in, name the room, and share one link with everyone joining." },
  { n: "02", title: "Speak or type", body: "Each person's mic feeds live captions; typed messages get read aloud." },
  { n: "03", title: "Leave with a transcript", body: "A searchable transcript and AI summary are ready as soon as you hang up." },
];

export default function Landing({ onGetStarted, onLogin }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [joinOpen, setJoinOpen] = useState(false);

  return (
    <div className="bg-ink-50 dark:bg-ink-950">
      <Navbar
        onGetStarted={onGetStarted}
        onLogin={onLogin}
        onJoinCall={() => setJoinOpen(true)}
        menuOpen={menuOpen}
        setMenuOpen={setMenuOpen}
      />
      <Hero onGetStarted={onGetStarted} onJoinCall={() => setJoinOpen(true)} />
      <Features />
      <HowItWorks />
      <CtaBand onGetStarted={onGetStarted} />
      <Footer />
      <JoinCallModal open={joinOpen} onClose={() => setJoinOpen(false)} />
    </div>
  );
}

function Navbar({ onGetStarted, onLogin, onJoinCall, menuOpen, setMenuOpen }) {
  return (
    <header className="sticky top-0 z-30 border-b border-ink-100 bg-white/80 backdrop-blur dark:border-ink-800 dark:bg-ink-950/80">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-6">
        <Logo hindi />

        <nav className="hidden items-center gap-8 md:flex">
          {NAV_LINKS.map((link) => (
            <a
              key={link.href}
              href={link.href}
              className="text-sm font-medium text-ink-600 hover:text-ink-900 dark:text-ink-300 dark:hover:text-white"
            >
              {link.label}
            </a>
          ))}
        </nav>

        <div className="flex items-center gap-2">
          <ThemeToggle />
          <div className="hidden items-center gap-3 md:flex">
            <Button variant="ghost" size="sm" onClick={onJoinCall}>
              Join a call
            </Button>
            <Button variant="ghost" size="sm" onClick={onLogin}>
              Log in
            </Button>
            <Button variant="gradient" size="sm" onClick={onGetStarted}>
              Get started
            </Button>
          </div>

          <button
            type="button"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-ink-600 hover:bg-ink-100 dark:text-ink-300 dark:hover:bg-ink-800 md:hidden"
            aria-label={menuOpen ? "Close menu" : "Open menu"}
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen(!menuOpen)}
          >
            {menuOpen ? <X className="h-5 w-5" aria-hidden="true" /> : <Menu className="h-5 w-5" aria-hidden="true" />}
          </button>
        </div>
      </div>

      {menuOpen && (
        <div className="border-t border-ink-100 px-6 py-4 dark:border-ink-800 md:hidden">
          <nav className="flex flex-col gap-3">
            {NAV_LINKS.map((link) => (
              <a
                key={link.href}
                href={link.href}
                className="text-sm font-medium text-ink-600 dark:text-ink-300"
                onClick={() => setMenuOpen(false)}
              >
                {link.label}
              </a>
            ))}
          </nav>
          <div className="mt-4 flex flex-col gap-2">
            <Button variant="secondary" onClick={onJoinCall}>
              Join a call
            </Button>
            <Button variant="secondary" onClick={onLogin}>
              Log in
            </Button>
            <Button variant="gradient" onClick={onGetStarted}>
              Get started
            </Button>
          </div>
        </div>
      )}
    </header>
  );
}

function Hero({ onGetStarted, onJoinCall }) {
  return (
    <section className="relative overflow-hidden">
      <div
        className="absolute inset-0 bg-grid-light [mask-image:radial-gradient(ellipse_60%_50%_at_50%_0%,black_40%,transparent_100%)] dark:bg-none"
        aria-hidden="true"
      />

      <div className="relative mx-auto grid max-w-6xl gap-16 px-6 pb-20 pt-16 lg:grid-cols-2 lg:items-center lg:pb-32 lg:pt-24">
        <div>
          <span className="inline-flex items-center gap-2 rounded-full border border-ink-200 bg-white px-3 py-1 text-xs font-medium text-ink-600 shadow-soft dark:border-ink-700 dark:bg-ink-900 dark:text-ink-300">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
            Built for India's 63M+ deaf &amp; hard-of-hearing
          </span>

          <h1 className="mt-6 font-display text-5xl font-extrabold leading-[1.05] tracking-tight text-ink-900 dark:text-white sm:text-6xl">
            Captions for
            <br />
            every voice on{" "}
            <span className="bg-gradient-to-r from-brand-600 to-accent-700 bg-clip-text text-transparent dark:from-brand-600 dark:via-brand-400 dark:to-accent-500">
              the call.
            </span>
          </h1>

          <p className="mt-6 max-w-md text-lg text-ink-600 dark:text-ink-400">
            Live English and Hindi captions under every speaker, typed messages read aloud to
            the room, and a searchable transcript when you're done — open source and
            self-hostable.
          </p>

          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <Button variant="gradient" size="lg" onClick={onGetStarted}>
              Start a free call
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Button>
            <Button variant="secondary" size="lg" href="#how-it-works">
              See how it works
            </Button>
          </div>

          <button
            type="button"
            onClick={onJoinCall}
            className="mt-4 text-sm font-medium text-ink-600 hover:text-brand-700 dark:text-ink-400 dark:hover:text-brand-400"
          >
            Have a call link? Join instead →
          </button>

          <ul className="mt-10 flex flex-wrap gap-x-6 gap-y-3">
            {TRUST_ITEMS.map(({ icon: Icon, label }) => (
              <li key={label} className="flex items-center gap-2 text-sm text-ink-600 dark:text-ink-400">
                <Icon className="h-4 w-4 text-ink-400 dark:text-ink-600" aria-hidden="true" />
                {label}
              </li>
            ))}
          </ul>
        </div>

        <CallMockup />
      </div>
    </section>
  );
}

function CallMockup() {
  return (
    <div className="relative mx-auto w-full max-w-md lg:mx-0">
      <div
        className="absolute -top-10 left-4 h-64 w-64 rounded-full bg-brand-400/30 blur-3xl"
        aria-hidden="true"
      />
      <div
        className="absolute -bottom-10 right-0 h-64 w-64 rounded-full bg-accent-400/30 blur-3xl"
        aria-hidden="true"
      />

      <div className="relative rotate-2 rounded-[28px] bg-ink-950 p-2.5 shadow-popover transition-transform duration-500 hover:rotate-0">
        <div className="flex items-center gap-1.5 px-3 py-2">
          <span className="h-2.5 w-2.5 rounded-full bg-rose-500/80" aria-hidden="true" />
          <span className="h-2.5 w-2.5 rounded-full bg-amber-400/80" aria-hidden="true" />
          <span className="h-2.5 w-2.5 rounded-full bg-emerald-500/80" aria-hidden="true" />
          <span className="ml-2 text-xs font-medium text-ink-400">Weekly team sync</span>
        </div>

        <div className="grid grid-cols-2 gap-1.5 px-1.5">
          <div className="relative aspect-[4/5] overflow-hidden rounded-xl bg-gradient-to-br from-brand-500 to-brand-800">
            <span className="absolute left-2 top-2 rounded bg-black/30 px-1.5 py-0.5 text-[11px] font-medium text-white">
              Aditi
            </span>
            <div className="absolute inset-x-0 bottom-0 bg-black/45 px-2 py-1.5 text-[11px] leading-snug text-white">
              Can everyone see the <span className="text-white/45">screen share</span>
            </div>
          </div>
          <div className="relative aspect-[4/5] overflow-hidden rounded-xl bg-gradient-to-br from-accent-400 to-accent-600">
            <span className="absolute left-2 top-2 rounded bg-black/30 px-1.5 py-0.5 text-[11px] font-medium text-white">
              Rahul
            </span>
            <div className="absolute inset-x-0 bottom-0 bg-black/45 px-2 py-1.5 text-[11px] leading-snug text-white">
              हाँ, ये ठीक <span className="text-white/45">दिख रहा है</span>
            </div>
          </div>
        </div>

        <div className="mt-1.5 flex items-center justify-center gap-3 rounded-b-2xl border-t border-white/5 py-3">
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-white">
            <Mic className="h-4 w-4" aria-hidden="true" />
          </span>
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-white">
            <Video className="h-4 w-4" aria-hidden="true" />
          </span>
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-brand-600 text-white">
            <Captions className="h-4 w-4" aria-hidden="true" />
          </span>
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-rose-600 text-white">
            <PhoneOff className="h-4 w-4" aria-hidden="true" />
          </span>
        </div>
      </div>

      <div className="absolute -left-6 top-8 hidden animate-float items-center gap-2.5 rounded-xl bg-white p-3 shadow-popover dark:bg-ink-800 sm:flex">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-50 text-brand-600 dark:bg-brand-500/10 dark:text-brand-300">
          <Volume2 className="h-4 w-4" aria-hidden="true" />
        </span>
        <div>
          <p className="text-xs font-semibold text-ink-800 dark:text-white">Typed message</p>
          <p className="text-xs text-ink-600 dark:text-ink-400">"Can you repeat that?"</p>
        </div>
      </div>

      <div
        className="absolute -right-3 -top-4 hidden animate-float items-center gap-1.5 rounded-full bg-white py-1.5 pl-2 pr-3 text-xs font-medium text-ink-700 shadow-popover dark:bg-ink-800 dark:text-ink-200 sm:flex"
        style={{ animationDelay: "1.2s" }}
      >
        <CheckCircle2 className="h-4 w-4 text-emerald-500" aria-hidden="true" />
        Caption delay ~2s
      </div>
    </div>
  );
}

function Features() {
  return (
    <section
      id="features"
      className="relative overflow-hidden border-y border-ink-100 bg-ink-50 py-24 dark:border-ink-800 dark:bg-ink-900/40"
    >
      <div
        className="pointer-events-none absolute -left-24 top-0 h-80 w-80 rounded-full bg-brand-200/40 blur-3xl dark:bg-brand-500/10"
        aria-hidden="true"
      />
      <div
        className="pointer-events-none absolute -right-24 bottom-0 h-80 w-80 rounded-full bg-accent-200/40 blur-3xl dark:bg-accent-500/10"
        aria-hidden="true"
      />

      <div className="relative mx-auto max-w-6xl px-6">
        <div className="max-w-2xl">
          <p className="text-sm font-semibold uppercase tracking-wide text-brand-600 dark:text-brand-400">
            Why SpeakSetu
          </p>
          <h2 className="mt-2 font-display text-3xl font-bold tracking-tight text-ink-900 dark:text-white sm:text-4xl">
            Built for how real calls actually go
          </h2>
        </div>

        <div className="mt-12 grid gap-6 sm:grid-cols-2">
          {FEATURES.map(({ icon: Icon, accent, title, body }) => (
            <div
              key={title}
              className="group rounded-2xl border border-ink-100 bg-white p-8 shadow-soft
                transition-all duration-300 ease-out
                hover:-translate-y-1.5 hover:border-brand-200 hover:shadow-popover
                dark:border-ink-800 dark:bg-ink-900 dark:hover:border-brand-700"
            >
              <span
                className={`flex h-12 w-12 items-center justify-center rounded-xl transition-transform duration-300 group-hover:scale-110 ${ACCENTS[accent]}`}
              >
                <Icon className="h-6 w-6" aria-hidden="true" />
              </span>
              <h3 className="mt-5 text-lg font-semibold text-ink-900 dark:text-white">{title}</h3>
              <p className="mt-2 text-ink-600 dark:text-ink-400">{body}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function HowItWorks() {
  return (
    <section id="how-it-works" className="py-24">
      <div className="mx-auto max-w-6xl px-6">
        <div className="max-w-2xl">
          <p className="text-sm font-semibold uppercase tracking-wide text-brand-600 dark:text-brand-400">
            How it works
          </p>
          <h2 className="mt-2 font-display text-3xl font-bold tracking-tight text-ink-900 dark:text-white sm:text-4xl">
            From link to transcript in three steps
          </h2>
        </div>

        <div className="mt-14 grid gap-6 sm:grid-cols-3">
          {STEPS.map((step) => (
            <div
              key={step.n}
              className="group rounded-2xl border border-ink-100 bg-white p-7 shadow-soft
                transition-all duration-300 ease-out
                hover:-translate-y-1.5 hover:border-brand-200 hover:shadow-popover
                dark:border-ink-800 dark:bg-ink-900 dark:hover:border-brand-700"
            >
              <span
                className="flex h-11 w-11 items-center justify-center rounded-full bg-gradient-to-br
                  from-brand-600 to-accent-700 text-sm font-semibold text-white shadow-soft
                  transition-transform duration-300 group-hover:scale-110"
              >
                {step.n}
              </span>
              <h3 className="mt-5 font-semibold text-ink-900 dark:text-white">{step.title}</h3>
              <p className="mt-1.5 text-ink-600 dark:text-ink-400">{step.body}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function CtaBand({ onGetStarted }) {
  return (
    <section className="px-6 pb-24">
      <div className="mx-auto max-w-6xl overflow-hidden rounded-3xl bg-gradient-to-r from-brand-700 via-brand-600 to-accent-700 px-8 py-14 text-center shadow-popover sm:px-16">
        <h2 className="font-display text-3xl font-bold tracking-tight text-white sm:text-4xl">
          Ready to make your next call accessible?
        </h2>
        <p className="mx-auto mt-3 max-w-md text-brand-100">
          It's free, open source, and takes about a minute to set up your first room.
        </p>
        <Button
          variant="light"
          size="lg"
          onClick={onGetStarted}
          className="mt-8 transition-transform hover:scale-[1.03]"
        >
          Create your first call
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
    </section>
  );
}

function JoinCallModal({ open, onClose }) {
  const navigate = useNavigate();
  const [value, setValue] = useState("");
  const [error, setError] = useState(null);
  const dialogRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    dialogRef.current?.focus();

    function onKeyDown(e) {
      if (e.key === "Escape") {
        onClose();
        return;
      }
      if (e.key !== "Tab" || !dialogRef.current) return;
      const focusable = dialogRef.current.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  function handleSubmit(e) {
    e.preventDefault();
    const roomId = extractRoomId(value);
    if (!roomId) {
      setError("That doesn't look like a call link or code.");
      return;
    }
    navigate(`/rooms/${roomId}/lobby`);
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink-950/60 px-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="join-call-title"
        tabIndex={-1}
        className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-popover outline-none animate-fade-in dark:bg-ink-900"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 id="join-call-title" className="text-lg font-semibold text-ink-900 dark:text-white">
            Join a call
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="inline-flex h-7 w-7 items-center justify-center rounded-full text-ink-400 hover:bg-ink-100 dark:hover:bg-ink-800"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        <p className="mt-1 text-sm text-ink-600 dark:text-ink-400">
          Paste the link someone shared with you, or enter the call code.
        </p>
        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          <Input
            autoFocus
            aria-label="Call link or code"
            placeholder="e.g. a shared call link or code"
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              setError(null);
            }}
          />
          {error && <p className="text-sm text-rose-600 dark:text-rose-400">{error}</p>}
          <Button type="submit" className="w-full">
            Join
          </Button>
        </form>
      </div>
    </div>
  );
}

function Footer() {
  return (
    <footer className="border-t border-ink-100 py-10 dark:border-ink-800">
      <div className="mx-auto flex max-w-6xl flex-col items-center gap-3 px-6 text-center sm:flex-row sm:justify-between sm:text-left">
        <Logo hindi />
        <p className="text-sm text-ink-600 dark:text-ink-400">
          Open source · MIT licensed · built for deaf and hard-of-hearing users first.
        </p>
      </div>
    </footer>
  );
}
