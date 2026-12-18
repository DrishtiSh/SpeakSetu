import { Link } from "react-router-dom";
import { FileText, ArrowLeft } from "lucide-react";
import Card from "../components/ui/Card.jsx";
import Logo from "../components/Logo.jsx";
import ThemeToggle from "../components/ThemeToggle.jsx";
import { usePageTitle } from "../lib/usePageTitle.js";

// TODO: GET /api/rooms/:id/transcript (with ?q= search) and /summary, text download.
export default function Transcript() {
  usePageTitle("Transcript");
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-ink-50 px-6 dark:bg-ink-950">
      <div className="mb-8 flex items-center gap-3">
        <Logo hindi />
        <ThemeToggle />
      </div>

      <Card className="flex w-full max-w-md flex-col items-center gap-2 px-8 py-12 text-center animate-fade-in">
        <span className="flex h-11 w-11 items-center justify-center rounded-full bg-brand-50 text-brand-600 dark:bg-brand-500/10 dark:text-brand-300">
          <FileText className="h-5 w-5" aria-hidden="true" />
        </span>
        <p className="font-medium text-ink-800 dark:text-white">Transcript coming soon</p>
        <p className="text-sm text-ink-600 dark:text-ink-400">
          Searchable transcripts and AI call summaries land in a future milestone.
        </p>
        <Link
          to="/"
          className="mt-4 inline-flex items-center gap-1.5 text-sm font-medium text-brand-600 hover:text-brand-700 dark:text-brand-400 dark:hover:text-brand-300"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back home
        </Link>
      </Card>
    </main>
  );
}
