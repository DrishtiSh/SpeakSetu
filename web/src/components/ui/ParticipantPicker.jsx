import { useEffect, useMemo, useRef, useState } from "react";
import { Search, X, Mail } from "lucide-react";
import { apiFetch } from "../../lib/api.js";

// Deliberately simple, same as the backend's — just enough to decide
// whether to offer "invite by email" for the current query, not full
// RFC 5322 validation.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Debounced "invite people" search-and-pick field: types a name to find an
// existing SpeakSetu account, or a full email — which can either match an
// existing account or, if it doesn't, be added as a bare-email invite (that
// person gets an email even with no account yet). Selections show as
// removable chips: a small mail icon marks the email-only ones. Full
// keyboard support: arrow keys move through results, Enter picks the
// highlighted one, Escape closes the list.
export default function ParticipantPicker({ selected, onChange }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const timeoutRef = useRef(null);
  const inputId = "invite-people-search";
  const listboxId = "invite-people-results";

  useEffect(() => {
    clearTimeout(timeoutRef.current);
    if (query.trim().length < 2) {
      setResults([]);
      return;
    }
    timeoutRef.current = setTimeout(() => {
      apiFetch(`/api/users/search?q=${encodeURIComponent(query.trim())}`)
        .then((users) => {
          setResults(users.filter((u) => !selected.some((s) => s.kind === "user" && s.id === u.id)));
          setActiveIndex(-1);
        })
        .catch(() => setResults([]));
    }, 250);
    return () => clearTimeout(timeoutRef.current);
  }, [query, selected]);

  // Offered as an extra option below the name-search results whenever the
  // query is a full, valid-looking email that isn't already an exact match
  // among `results` or already picked — covers someone with no account yet.
  const trimmedQuery = query.trim().toLowerCase();
  const emailOption = useMemo(() => {
    if (!EMAIL_RE.test(trimmedQuery)) return null;
    if (results.some((u) => u.display_name?.toLowerCase() === trimmedQuery)) return null;
    if (selected.some((s) => (s.kind === "email" ? s.email : null) === trimmedQuery)) return null;
    return trimmedQuery;
  }, [trimmedQuery, results, selected]);

  function addUser(user) {
    onChange([...selected, { kind: "user", id: user.id, display_name: user.display_name }]);
    setQuery("");
    setResults([]);
    setOpen(false);
    setActiveIndex(-1);
  }

  function addEmail(email) {
    onChange([...selected, { kind: "email", email }]);
    setQuery("");
    setResults([]);
    setOpen(false);
    setActiveIndex(-1);
  }

  function removeAt(index) {
    onChange(selected.filter((_, i) => i !== index));
  }

  const optionCount = results.length + (emailOption ? 1 : 0);

  function onKeyDown(e) {
    if (!open || optionCount === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((i) => (i + 1) % optionCount);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) => (i <= 0 ? optionCount - 1 : i - 1));
    } else if (e.key === "Enter" && activeIndex >= 0) {
      e.preventDefault();
      if (activeIndex < results.length) addUser(results[activeIndex]);
      else if (emailOption) addEmail(emailOption);
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  }

  return (
    <div>
      <label htmlFor={inputId} className="mb-1.5 block text-sm font-medium text-ink-700 dark:text-ink-300">
        Invite people <span className="font-normal text-ink-600 dark:text-ink-400">(optional)</span>
      </label>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-600 dark:text-ink-400" aria-hidden="true" />
        <input
          id={inputId}
          role="combobox"
          aria-expanded={open && results.length > 0}
          aria-controls={listboxId}
          aria-activedescendant={activeIndex >= 0 ? `${listboxId}-${activeIndex}` : undefined}
          autoComplete="off"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={onKeyDown}
          placeholder="Name, or a full email to invite anyone"
          className="w-full rounded-lg border border-ink-200 bg-white py-2.5 pl-10 pr-3 text-sm text-ink-900
            placeholder:text-ink-600 transition-shadow
            focus:border-brand-400 focus:outline-none focus:ring-2 focus:ring-brand-100
            dark:border-ink-700 dark:bg-ink-800 dark:text-white dark:placeholder:text-ink-300
            dark:focus:border-brand-500 dark:focus:ring-brand-900/40"
        />
        {open && optionCount > 0 && (
          <div
            id={listboxId}
            role="listbox"
            aria-label="Matching people"
            className="absolute z-20 mt-1 w-full overflow-hidden rounded-lg border border-ink-200 bg-white shadow-popover dark:border-ink-700 dark:bg-ink-800"
          >
            {results.map((u, i) => (
              <button
                key={u.id}
                id={`${listboxId}-${i}`}
                role="option"
                aria-selected={i === activeIndex}
                type="button"
                onMouseEnter={() => setActiveIndex(i)}
                onMouseDown={() => addUser(u)}
                className={`flex w-full items-center px-3 py-2 text-left text-sm ${
                  i === activeIndex ? "bg-ink-50 dark:bg-ink-700" : ""
                }`}
              >
                <span className="font-medium text-ink-800 dark:text-ink-100">{u.display_name}</span>
              </button>
            ))}
            {emailOption && (
              <button
                id={`${listboxId}-${results.length}`}
                role="option"
                aria-selected={activeIndex === results.length}
                type="button"
                onMouseEnter={() => setActiveIndex(results.length)}
                onMouseDown={() => addEmail(emailOption)}
                className={`flex w-full items-center gap-2 px-3 py-2 text-left text-sm ${
                  activeIndex === results.length ? "bg-ink-50 dark:bg-ink-700" : ""
                }`}
              >
                <Mail className="h-3.5 w-3.5 shrink-0 text-ink-600 dark:text-ink-400" aria-hidden="true" />
                <span className="text-ink-800 dark:text-ink-100">
                  Invite <span className="font-medium">{emailOption}</span> by email
                </span>
              </button>
            )}
          </div>
        )}
      </div>

      {selected.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2">
          {selected.map((s, i) => (
            <span
              key={s.kind === "user" ? `user:${s.id}` : `email:${s.email}`}
              className="inline-flex items-center gap-1.5 rounded-full bg-brand-50 py-1 pl-3 pr-1.5 text-xs font-medium text-brand-700 dark:bg-brand-500/10 dark:text-brand-300"
              title={s.kind === "email" ? "No SpeakSetu account yet — will get an emailed invite" : undefined}
            >
              {s.kind === "email" && <Mail className="h-3 w-3 shrink-0" aria-hidden="true" />}
              {s.kind === "user" ? s.display_name : s.email}
              <button
                type="button"
                onClick={() => removeAt(i)}
                aria-label={`Remove ${s.kind === "user" ? s.display_name : s.email} from invite list`}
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
