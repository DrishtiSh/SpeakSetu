import { Compass } from "lucide-react";
import Button from "../components/ui/Button.jsx";
import Card from "../components/ui/Card.jsx";
import Logo from "../components/Logo.jsx";
import { usePageTitle } from "../lib/usePageTitle.js";

export default function NotFound() {
  usePageTitle("Page not found");
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-ink-50 px-6 dark:bg-ink-950">
      <div className="mb-8">
        <Logo hindi />
      </div>
      <Card className="w-full max-w-md p-8 text-center animate-fade-in">
        <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-brand-50 text-brand-600 dark:bg-brand-500/10 dark:text-brand-400">
          <Compass className="h-5 w-5" aria-hidden="true" />
        </span>
        <p className="mt-4 font-medium text-ink-800 dark:text-white">Page not found</p>
        <p className="mt-1 text-sm text-ink-600 dark:text-ink-400">
          That page doesn't exist, or it may have moved.
        </p>
        <Button href="/" variant="secondary" className="mt-6 w-full">
          Back home
        </Button>
      </Card>
    </main>
  );
}
