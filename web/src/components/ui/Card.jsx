export default function Card({ className = "", children, ...props }) {
  return (
    <div
      className={`rounded-2xl border border-ink-100 bg-white shadow-soft dark:border-ink-800 dark:bg-ink-900 ${className}`}
      {...props}
    >
      {children}
    </div>
  );
}
