import { useEffect } from "react";

// Keeps the browser tab title specific to the page instead of a single
// static string everywhere, restoring the default when the page unmounts.
export function usePageTitle(title) {
  useEffect(() => {
    const previous = document.title;
    document.title = title ? `${title} · SpeakSetu` : "SpeakSetu";
    return () => {
      document.title = previous;
    };
  }, [title]);
}
