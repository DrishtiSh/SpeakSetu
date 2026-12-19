import { Link } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import Card from "../components/ui/Card.jsx";
import Logo from "../components/Logo.jsx";
import ThemeToggle from "../components/ThemeToggle.jsx";
import { usePageTitle } from "../lib/usePageTitle.js";

export default function Privacy() {
  usePageTitle("Privacy");
  return (
    <main className="min-h-screen bg-ink-50 px-6 py-10 dark:bg-ink-950">
      <div className="mx-auto max-w-2xl">
        <div className="mb-8 flex items-center justify-between">
          <Logo hindi />
          <ThemeToggle />
        </div>

        <Card className="p-8">
          <h1 className="text-xl font-semibold text-ink-900 dark:text-white">Privacy</h1>
          <p className="mt-1 text-sm text-ink-600 dark:text-ink-400">Last updated December 2026.</p>

          <div className="mt-6 space-y-5 text-sm leading-relaxed text-ink-700 dark:text-ink-300">
            <p>
              SpeakSetu is open source and self-hostable — anyone can run their own copy, in which case
              this notice describes the data handling of that copy, not ours. This page covers the hosted
              version you're using now.
            </p>

            <section>
              <h2 className="font-medium text-ink-900 dark:text-white">What we store</h2>
              <ul className="mt-2 list-disc space-y-1 pl-5">
                <li>Your account: email, display name, spoken language, and caption preferences.</li>
                <li>Call metadata: who hosted and joined each call, and when.</li>
                <li>Chat and typed-speech messages sent during a call.</li>
                <li>A guest account created by joining without registering, tied only to that device.</li>
              </ul>
            </section>

            <section>
              <h2 className="font-medium text-ink-900 dark:text-white">Audio and video</h2>
              <p className="mt-2">
                Calls run over WebRTC and are not recorded. Live captions and call transcripts are planned
                but not yet built — once they are, this page will describe exactly what's kept, for how
                long, and how to delete it.
              </p>
            </section>

            <section>
              <h2 className="font-medium text-ink-900 dark:text-white">Who can see what</h2>
              <p className="mt-2">
                Chat and typed-speech messages are visible to everyone in that call. A host can see who's
                waiting in the lobby and who's in the call. We don't sell or share your data with third
                parties.
              </p>
            </section>

            <section>
              <h2 className="font-medium text-ink-900 dark:text-white">Your choices</h2>
              <p className="mt-2">
                You can delete your account's data by contacting us, or by self-hosting your own instance
                for full control. Guest accounts are discarded automatically.
              </p>
            </section>
          </div>

          <Link
            to="/"
            className="mt-8 inline-flex items-center gap-1.5 text-sm font-medium text-brand-600 hover:text-brand-700 dark:text-brand-400 dark:hover:text-brand-300"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Back home
          </Link>
        </Card>
      </div>
    </main>
  );
}
