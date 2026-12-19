import { useId } from "react";

export default function Input({ label, error, icon: Icon, trailing, className = "", ...props }) {
  const autoId = useId();
  const id = props.id ?? autoId;

  return (
    <div className={className}>
      {label && (
        <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-ink-700 dark:text-ink-300">
          {label}
        </label>
      )}
      <div className="relative">
        {Icon && (
          <Icon
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-600 dark:text-ink-400"
            aria-hidden="true"
          />
        )}
        <input
          id={id}
          className={`w-full rounded-lg border border-ink-200 bg-white py-2.5 text-sm text-ink-900
            placeholder:text-ink-600 transition-shadow
            focus:border-brand-400 focus:outline-none focus:ring-2 focus:ring-brand-100
            dark:border-ink-700 dark:bg-ink-800 dark:text-white dark:placeholder:text-ink-300
            dark:focus:border-brand-500 dark:focus:ring-brand-900/40
            ${Icon ? "pl-10" : "pl-3"} ${trailing ? "pr-10" : "pr-3"}
            ${error ? "border-rose-300 focus:border-rose-400 focus:ring-rose-100" : ""}`}
          aria-invalid={error ? "true" : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          {...props}
        />
        {trailing && <div className="absolute right-3 top-1/2 -translate-y-1/2">{trailing}</div>}
      </div>
      {error && (
        <p id={`${id}-error`} className="mt-1.5 text-sm text-rose-600 dark:text-rose-400">
          {error}
        </p>
      )}
    </div>
  );
}
