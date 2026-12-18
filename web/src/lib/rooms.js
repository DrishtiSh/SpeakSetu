// A pasted value might be a bare call code or a full shared link
// (".../rooms/<uuid>/lobby") — a room id is a UUID either way, so just look
// for one rather than branching on whether it's a URL.
const UUID_RE = /[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/;

export function extractRoomId(input) {
  const match = input.trim().match(UUID_RE);
  return match ? match[0] : null;
}
