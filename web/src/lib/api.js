const API_BASE = import.meta.env.VITE_API_BASE ?? "http://localhost:4000";

// TODO: attach the JWT (Authorization header) once auth exists.
export async function apiFetch(path, options = {}) {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { "Content-Type": "application/json", ...options.headers },
    ...options,
  });
  if (!res.ok) throw new Error(`${options.method ?? "GET"} ${path} -> ${res.status}`);
  return res.json();
}
