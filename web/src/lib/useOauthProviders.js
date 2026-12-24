import { useEffect, useState } from "react";
import { API_BASE } from "./api.js";

// Which Google/Microsoft sign-in options the server has set up -- fetched
// once per page load and shared by every component that asks. Until it
// answers (or if it fails) nothing is shown, so a button never appears
// briefly and then vanishes, and a server without a provider configured
// never shows a button that would only lead to an error.
let cached = null;

function load() {
  if (!cached) {
    cached = fetch(`${API_BASE}/api/auth/providers`)
      .then((res) => (res.ok ? res.json() : { google: false, microsoft: false }))
      .catch(() => ({ google: false, microsoft: false }));
  }
  return cached;
}

export function useOauthProviders() {
  const [providers, setProviders] = useState({ google: false, microsoft: false });
  useEffect(() => {
    let active = true;
    load().then((p) => active && setProviders(p));
    return () => {
      active = false;
    };
  }, []);
  return providers;
}
