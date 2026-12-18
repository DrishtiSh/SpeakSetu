import { useEffect, useRef, useState } from "react";
import { Search, X } from "lucide-react";
import { apiFetch } from "../../lib/api.js";

// Debounced "invite people" search-and-pick field: types a name/email, picks
// from matching SpeakSetu accounts, selections show as removable chips.
export default function ParticipantPicker({ selected, onChange }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  const [open, setOpen] = useState(false);
  const timeoutRef = useRef(null);

  useEffect(() => {
    clearTimeout(timeoutRef.current);
    if (query.trim().length < 2) {
      setResults([]);
      return;
    }
    timeoutRef.current = setTimeout(() => {
      apiFetch(`/api/users/search?q=${encodeURIComponent(query.trim())}`)
        .then((users) => setResults(users.filter((u) => !selected.some((s) => s.id === u.id))))
        .catch(() => setResults([]));
    }, 250);
    return () => clearTimeout(timeoutRef.current);
  }, [query, selected]);

  function addUser(user) {
    onChange([...selected, user]);
    setQuery("");
    setResults([]);
    setOpen(false);
  }

  function removeUser(id) {
    onChange(selected.filter((u) => u.id !== id));
  }

  return (
    <div>
      <label className="mb-1.5 block text-sm font-medium text-ink-700 dark:text-ink-300">
        Invite people <span className="font-normal text-ink-400">(optional)</span>
      </label>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" aria-hidden="true" />
        <input
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          placeholder="Search by name or email"
          className="w-full rounded-lg border border-ink-200 bg-white py-2.5 pl-10 pr-3 text-sm text-ink-900
            placeholder:text-ink-400 transition-shadow
            focus:border-brand-400 focus:outline-none focus:ring-2 focus:ring-brand-100
            dark:border-ink-700 dark:bg-ink-800 dark:text-white dark:placeholder:text-ink-500
            dark:focus:border-brand-500 dark:focus:ring-brand-900/40"
        />
        {open && results.length > 0 && (
          <div className="absolute z-20 mt-1 w-full overflow-hidden rounded-lg border border-ink-200 bg-white shadow-popover dark:border-ink-700 dark:bg-ink-800">
            {results.map((u) => (
              <button
                key={u.id}
                type="button"
                onMouseDown={() => addUser(u)}
                className="flex w-full flex-col items-start px-3 py-2 text-left text-sm hover:bg-ink-50 dark:hover:bg-ink-700"
              >
                <span className="font-medium text-ink-800 dark:text-ink-100">{u.display_name}</span>
                <span className="text-xs text-ink-500 dark:text-ink-400">{u.email}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {selected.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2">
          {selected.map((u) => (
            <span
              key={u.id}
              className="inline-flex items-center gap-1.5 rounded-full bg-brand-50 py-1 pl-3 pr-1.5 text-xs font-medium text-brand-700 dark:bg-brand-500/10 dark:text-brand-300"
            >
              {u.display_name}
              <button
                type="button"
                onClick={() => removeUser(u.id)}
                className="rounded-full p-0.5 hover:bg-brand-100 dark:hover:bg-brand-500/20"
              >
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
