import { Loader2 } from "lucide-react";

const base =
  "inline-flex items-center justify-center gap-2 font-medium rounded-lg transition-all " +
  "disabled:opacity-50 disabled:pointer-events-none select-none";

// Each variant owns every color utility it needs (bg/text/border, light and dark).
// Never fight a variant's color with an ad-hoc className — add a variant instead,
// so there's exactly one rule per CSS property and no order-dependent override.
const variants = {
  primary:
    "bg-brand-600 text-white hover:bg-brand-700 active:bg-brand-800",
  secondary:
    "bg-white text-ink-700 border border-ink-200 hover:bg-ink-50 active:bg-ink-100 " +
    "dark:bg-ink-800 dark:text-ink-200 dark:border-ink-700 dark:hover:bg-ink-700",
  ghost:
    "text-ink-600 hover:bg-ink-100 active:bg-ink-200 dark:text-ink-300 dark:hover:bg-ink-800",
  danger: "bg-rose-600 text-white hover:bg-rose-700 active:bg-rose-800",
  gradient:
    "bg-gradient-to-r from-brand-600 to-accent-700 text-white hover:brightness-110 active:brightness-95",
  light: "bg-white text-brand-700 hover:bg-brand-50 active:bg-brand-100",
};

const sizes = {
  sm: "text-sm px-3 py-1.5",
  md: "text-sm px-4 py-2.5",
  lg: "text-base px-5 py-3",
};

export default function Button({
  variant = "primary",
  size = "md",
  loading = false,
  className = "",
  children,
  disabled,
  href,
  ...props
}) {
  const classes = `${base} ${variants[variant]} ${sizes[size]} ${className}`;

  if (href) {
    return (
      <a href={href} className={classes} {...props}>
        {children}
      </a>
    );
  }

  return (
    <button className={classes} disabled={disabled || loading} {...props}>
      {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
      {children}
    </button>
  );
}
