// A shared reference to the Socket.IO server, so REST routes (which don't
// otherwise see it) can push a real-time notification — e.g. telling an
// invited person about a new call without them having to reload the page.
let io = null;

export function setIo(instance) {
  io = instance;
}

export function getIo() {
  return io;
}
