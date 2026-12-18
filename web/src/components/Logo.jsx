// The brand mark ("Direction A · the arched bubble") is a fixed-color tile —
// it doesn't theme-switch with light/dark mode, same as any app icon.
function Mark({ className = "" }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
      <rect width="32" height="32" rx="7.5" fill="#0F766E" />
      <circle cx="16" cy="13" r="7" fill="#ffffff" />
      <rect x="9" y="13" width="14" height="10" rx="3.5" fill="#ffffff" />
      <path d="M10.5 21.5 L7.5 27 L15 22.5 Z" fill="#ffffff" />
      <rect x="12.5" y="15.5" width="9" height="2.3" rx="1.15" fill="#0B1F1E" />
      <rect x="12.5" y="19.3" width="5" height="2.3" rx="1.15" fill="#F59E0B" />
    </svg>
  );
}

// `hindi` renders the bilingual lockup (wordmark stacked over the Devanagari
// name) for spacious brand moments — the auth panel, the footer. Leave it off
// in compact single-line spots like the navbar and dashboard header.
export default function Logo({ className = "", tone = "default", hindi = false }) {
  const inverted = tone === "inverted";

  return (
    <span className={`inline-flex items-center gap-2.5 ${className}`}>
      <Mark className={`shrink-0 ${hindi ? "h-10 w-10" : "h-8 w-8"}`} />
      <span className="flex flex-col leading-tight">
        <span
          className={`font-display text-lg font-bold tracking-tight ${
            inverted ? "text-white" : "text-ink-900 dark:text-white"
          }`}
        >
          Speak
          <span className={inverted ? "text-brand-200" : "text-brand-600 dark:text-brand-400"}>Setu</span>
        </span>
        {hindi && (
          <span className={`text-sm ${inverted ? "text-brand-200" : "text-ink-500 dark:text-ink-400"}`}>
            स्पीकसेतु
          </span>
        )}
      </span>
    </span>
  );
}
