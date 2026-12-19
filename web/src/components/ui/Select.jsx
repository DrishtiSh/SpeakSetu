import { useId } from "react";
import { ChevronDown } from "lucide-react";

export default function Select({ label, className = "", children, ...props }) {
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
        <select
          id={id}
          className="w-full appearance-none rounded-lg border border-ink-200 bg-white px-3 py-2.5
            text-sm text-ink-900 transition-shadow
            focus:border-brand-400 focus:outline-none focus:ring-2 focus:ring-brand-100
            dark:border-ink-700 dark:bg-ink-800 dark:text-white
            dark:focus:border-brand-500 dark:focus:ring-brand-900/40"
          {...props}
        >
          {children}
        </select>
        <ChevronDown
          className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-600 dark:text-ink-400"
          aria-hidden="true"
        />
      </div>
    </div>
  );
}
