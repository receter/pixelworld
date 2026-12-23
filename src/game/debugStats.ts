// Numbers for the debug info in development: frames per second, and what
// goes over the socket. Only used behind import.meta.env.DEV, so builds
// leave it out.

/** How long the traffic is averaged over, in ms. */
export const TRAFFIC_WINDOW_MS = 5000;

interface Sample {
  at: number;
  bytes: number;
}

const frames: number[] = [];
const up: Sample[] = [];
const down: Sample[] = [];

function prune(list: { at: number }[] | number[], before: number) {
  let drop = 0;
  while (drop < list.length) {
    const item = list[drop];
    if ((typeof item === "number" ? item : item.at) >= before) break;
    drop++;
  }
  list.splice(0, drop);
}

/** The bytes a string has in UTF-8, without making a copy of it. */
function utf8Length(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code < 0xe000)
      bytes += 2; // half of 4
    else bytes += 3;
  }
  return bytes;
}

export const debugStats = {
  frame(now: number) {
    frames.push(now);
    prune(frames, now - 1000);
  },
  sent(message: string) {
    up.push({ at: performance.now(), bytes: utf8Length(message) });
  },
  received(message: string) {
    down.push({ at: performance.now(), bytes: utf8Length(message) });
  },
  snapshot() {
    const now = performance.now();
    prune(frames, now - 1000);
    prune(up, now - TRAFFIC_WINDOW_MS);
    prune(down, now - TRAFFIC_WINDOW_MS);
    const seconds = TRAFFIC_WINDOW_MS / 1000;
    const rate = (list: Sample[]) =>
      list.reduce((sum, { bytes }) => sum + bytes, 0) / seconds;
    return {
      fps: frames.length,
      upBytes: rate(up),
      downBytes: rate(down),
      upMessages: up.length / seconds,
      downMessages: down.length / seconds,
    };
  },
};
