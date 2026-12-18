import { useNavigate } from "react-router-dom";
import { Video, Loader2 } from "lucide-react";
import Button from "../components/ui/Button.jsx";
import Card from "../components/ui/Card.jsx";
import Logo from "../components/Logo.jsx";
import ThemeToggle from "../components/ThemeToggle.jsx";

// TODO: preview camera/mic, wait for host's `admit` socket event.
export default function Lobby() {
  const navigate = useNavigate();

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-ink-50 px-6 dark:bg-ink-950">
      <div className="mb-8 flex items-center gap-3">
        <Logo hindi />
        <ThemeToggle />
      </div>

      <Card className="w-full max-w-md p-8 text-center animate-fade-in">
        <div className="mx-auto flex aspect-video w-full items-center justify-center rounded-xl bg-ink-900">
          <Video className="h-8 w-8 text-ink-500" aria-hidden="true" />
        </div>

        <div className="mt-6 flex items-center justify-center gap-2 text-ink-700 dark:text-ink-200">
          <Loader2 className="h-4 w-4 animate-spin text-brand-600" aria-hidden="true" />
          <p className="font-medium">Waiting for the host to let you in</p>
        </div>
        <p className="mt-1 text-sm text-ink-500 dark:text-ink-400">
          You'll join the call as soon as they admit you.
        </p>

        <Button variant="secondary" className="mt-6 w-full" onClick={() => navigate("/")}>
          Leave lobby
        </Button>
      </Card>
    </main>
  );
}
