import { useEffect, useRef } from "react";

// Escape-to-close + a basic focus trap for anything that blocks the rest of
// the page (a true modal dialog), as opposed to a popover that leaves the
// rest of the page interactive.
export function useDialogA11y(onClose) {
  const ref = useRef(null);
  useEffect(() => {
    const node = ref.current;
    node?.focus();

    function onKeyDown(e) {
      if (e.key === "Escape") {
        onClose();
        return;
      }
      if (e.key !== "Tab" || !node) return;
      const focusable = node.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return ref;
}

// A centered overlay dialog: role="dialog", Escape to close, focus kept
// inside and returned to the trigger on close is the caller's job, and a
// click on the backdrop closes it. Render it only while open — mount/unmount
// it, don't pass it an `open` flag — so useDialogA11y's effect runs exactly
// once per time it's shown.
//
// `fixed` (the default) covers the whole viewport; pass `fixed={false}` to
// instead cover the nearest positioned ancestor (e.g. a full-screen call
// page that's already its own stacking context).
export default function Modal({ onClose, labelledBy, children, className = "", overlayClassName = "", fixed = true }) {
  const ref = useDialogA11y(onClose);
  return (
    <div
      className={`${fixed ? "fixed" : "absolute"} inset-0 z-40 flex items-center justify-center bg-ink-950/60 px-6 ${overlayClassName}`}
      onClick={onClose}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        tabIndex={-1}
        className={`outline-none ${className}`}
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  );
}
