import { useState } from "react";
import { createPortal } from "react-dom";
import { Copy, Check } from "lucide-react";

// A copy-to-clipboard icon button with a "Link copied!" toast, reused anywhere
// a call link can be copied (dashboard, room list, in-call details). The toast
// is portaled to <body> and fixed to the viewport so it's never clipped by an
// ancestor's overflow (e.g. the scrollable room list) or cut off near an edge.
export default function CopyLinkButton({ link, className = "", iconClassName = "h-4 w-4", children }) {
  const [copied, setCopied] = useState(false);

  function handleCopy() {
    navigator.clipboard.writeText(link);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  return (
    <>
      <button type="button" title="Copy call link" aria-label="Copy call link" onClick={handleCopy} className={className}>
        {copied ? <Check className={iconClassName} aria-hidden="true" /> : <Copy className={iconClassName} aria-hidden="true" />}
        {children}
      </button>
      {copied &&
        createPortal(
          <div
            role="status"
            className="fixed bottom-6 left-1/2 z-[9999] -translate-x-1/2 whitespace-nowrap rounded-lg bg-ink-900 px-4 py-2 text-sm font-medium text-white shadow-popover animate-fade-in"
          >
            Link copied!
          </div>,
          document.body
        )}
    </>
  );
}
