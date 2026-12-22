import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { FileText, ArrowLeft, Search, Download, Sparkles, AlertTriangle, CheckSquare } from "lucide-react";
import { apiFetch, ApiError } from "../lib/api.js";
import { formatWithZone } from "../lib/datetime.js";
import { usePageTitle } from "../lib/usePageTitle.js";
import { displayCaptionText } from "../lib/transliterate.js";
import Card from "../components/ui/Card.jsx";
import Input from "../components/ui/Input.jsx";
import Logo from "../components/Logo.jsx";
import ThemeToggle from "../components/ThemeToggle.jsx";

function formatTime(iso) {
  return new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function downloadTranscript(room, entries, script) {
  const lines = entries.map(
    (e) => `[${formatTime(e.at)}] ${e.speakerName}: ${displayCaptionText(e.text, e.lang, script)}`
  );
  const body = `${room.title}\n${lines.join("\n")}\n`;
  const blob = new Blob([body], { type: "text/plain;charset=utf-8" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `${(room.title || "call").replace(/[^a-z0-9]+/gi, "-").toLowerCase()}-transcript.txt`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(link.href);
}

export default function Transcript() {
  const { roomId } = useParams();
  usePageTitle("Transcript");

  const [room, setRoom] = useState(null);
  const [entries, setEntries] = useState(null);
  const [summary, setSummary] = useState(undefined); // undefined = not loaded yet, null = none available
  const [search, setSearch] = useState("");
  const [error, setError] = useState(null);
  const [captionScript, setCaptionScript] = useState("devanagari"); // how I read Hindi/Hinglish text here

  useEffect(() => {
    Promise.all([apiFetch(`/api/rooms/${roomId}`), apiFetch(`/api/rooms/${roomId}/summary`)])
      .then(([roomData, summaryData]) => {
        setRoom(roomData);
        setSummary(summaryData);
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : "Something went wrong. Try again."));
    apiFetch("/api/account")
      .then((data) => {
        if (data.caption_settings?.script) setCaptionScript(data.caption_settings.script);
      })
      .catch(() => {}); // devanagari default is a fine fallback if this fails
  }, [roomId]);

  useEffect(() => {
    if (!room) return undefined;
    const q = search.trim();
    const handle = setTimeout(() => {
      const query = q ? `?q=${encodeURIComponent(q)}` : "";
      apiFetch(`/api/rooms/${roomId}/transcript${query}`)
        .then(setEntries)
        .catch((err) => setError(err instanceof ApiError ? err.message : "Something went wrong. Try again."));
    }, 250);
    return () => clearTimeout(handle);
  }, [room, roomId, search]);

  const actionItems = useMemo(() => summary?.actionItems ?? [], [summary]);

  if (error) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center bg-ink-50 px-6 dark:bg-ink-950">
        <div className="mb-8 flex items-center gap-3">
          <Logo hindi />
          <ThemeToggle />
        </div>
        <Card className="flex w-full max-w-md flex-col items-center gap-2 px-8 py-12 text-center animate-fade-in">
          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-rose-50 text-rose-600 dark:bg-rose-500/10 dark:text-rose-400">
            <AlertTriangle className="h-5 w-5" aria-hidden="true" />
          </span>
          <p className="font-medium text-ink-800 dark:text-white">Couldn't open this transcript</p>
          <p className="text-sm text-ink-600 dark:text-ink-400">{error}</p>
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

  return (
    <main className="min-h-screen bg-ink-50 px-6 py-10 dark:bg-ink-950">
      <div className="mx-auto max-w-3xl">
        <div className="mb-6 flex items-center justify-between">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-ink-600 hover:text-brand-700 dark:text-ink-400 dark:hover:text-brand-400"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Back home
          </Link>
          <ThemeToggle />
        </div>

        {!room ? (
          <Card className="flex flex-col items-center gap-2 px-6 py-16 text-center">
            <FileText className="h-5 w-5 animate-pulse text-ink-400" aria-hidden="true" />
            <p className="text-sm text-ink-600 dark:text-ink-400">Loading transcript…</p>
          </Card>
        ) : (
          <>
            <h1 className="truncate text-xl font-semibold text-ink-900 dark:text-white">{room.title}</h1>
            {room.ended_at && (
              <p className="mt-1 text-sm text-ink-600 dark:text-ink-400">Ended {formatWithZone(room.ended_at)}</p>
            )}
            <p className="mt-1 text-xs text-ink-600 dark:text-ink-400">
              Captions are auto-generated and may contain errors. This transcript is auto-deleted 30 days after the
              call.
            </p>

            {summary === null ? (
              <Card className="mt-5 flex items-center gap-3 p-4">
                <Sparkles className="h-4 w-4 shrink-0 text-ink-400" aria-hidden="true" />
                <p className="text-sm text-ink-600 dark:text-ink-400">
                  No AI summary is available for this call.
                </p>
              </Card>
            ) : summary ? (
              <Card className="mt-5 p-5">
                <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-brand-600 dark:text-brand-400">
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  AI summary
                </p>
                <p className="mt-2 text-sm text-ink-700 dark:text-ink-200">{summary.summary}</p>
                {actionItems.length > 0 && (
                  <ul className="mt-3 space-y-1.5">
                    {actionItems.map((item, i) => (
                      <li key={i} className="flex items-start gap-2 text-sm text-ink-700 dark:text-ink-200">
                        <CheckSquare className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand-600 dark:text-brand-400" aria-hidden="true" />
                        {item}
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            ) : null}

            <div className="mt-6 flex items-center gap-3">
              <Input
                placeholder="Search the transcript"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                aria-label="Search the transcript"
                className="flex-1"
              />
              <button
                type="button"
                onClick={() => downloadTranscript(room, entries ?? [], captionScript)}
                disabled={!entries || entries.length === 0}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-ink-200 px-3 py-2 text-sm font-medium text-ink-700 hover:bg-ink-100 disabled:opacity-50 dark:border-ink-700 dark:text-ink-200 dark:hover:bg-ink-800"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                Download
              </button>
            </div>

            <Card className="mt-4 divide-y divide-ink-100 overflow-hidden dark:divide-ink-800">
              {!entries ? (
                <p className="px-5 py-10 text-center text-sm text-ink-600 dark:text-ink-400">Loading…</p>
              ) : entries.length === 0 ? (
                <p className="flex items-center justify-center gap-2 px-5 py-10 text-center text-sm text-ink-600 dark:text-ink-400">
                  <Search className="h-4 w-4" aria-hidden="true" />
                  {search ? "No messages match your search." : "No chat or typed-speech messages in this call."}
                </p>
              ) : (
                entries.map((e) => (
                  <div key={e.id} className="px-5 py-3">
                    <div className="flex items-baseline gap-2 text-sm">
                      <span className="font-medium text-ink-800 dark:text-ink-100">{e.speakerName}</span>
                      <span className="text-xs text-ink-600 dark:text-ink-400">{formatTime(e.at)}</span>
                    </div>
                    <p className="mt-0.5 text-sm text-ink-700 dark:text-ink-200">
                      {displayCaptionText(e.text, e.lang, captionScript)}
                    </p>
                  </div>
                ))
              )}
            </Card>
          </>
        )}
      </div>
    </main>
  );
}
