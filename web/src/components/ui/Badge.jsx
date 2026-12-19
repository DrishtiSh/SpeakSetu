const styles = {
  waiting:
    "bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-200 " +
    "dark:bg-amber-500/10 dark:text-amber-300 dark:ring-amber-500/30",
  live:
    "bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-200 " +
    "dark:bg-rose-500/10 dark:text-rose-300 dark:ring-rose-500/30",
  ended:
    "bg-ink-100 text-ink-600 ring-1 ring-inset ring-ink-200 " +
    "dark:bg-ink-800 dark:text-ink-300 dark:ring-ink-700",
  cancelled:
    "bg-ink-100 text-ink-600 ring-1 ring-inset ring-ink-200 " +
    "dark:bg-ink-800 dark:text-ink-300 dark:ring-ink-700",
  neutral:
    "bg-brand-50 text-brand-700 ring-1 ring-inset ring-brand-200 " +
    "dark:bg-brand-500/10 dark:text-brand-300 dark:ring-brand-500/30",
};

export default function Badge({ status = "neutral", children, className = "" }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium
        ${styles[status] ?? styles.neutral} ${className}`}
    >
      {status === "live" && (
        <span className="h-1.5 w-1.5 rounded-full bg-rose-500 animate-pulse-ring" aria-hidden="true" />
      )}
      {children}
    </span>
  );
}
