// `dateStyle`/`timeStyle` can't be combined with `timeZoneName` — V8 throws
// "Invalid option : option" — so showing the time zone means spelling out
// the fields by hand instead.
export function formatWithZone(date) {
  return new Date(date).toLocaleString([], {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
}
