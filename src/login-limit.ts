import type { Clock } from "./auth.js";

const MAX_FAILED_LOGINS = 5;
const WINDOW_MS = 15 * 60 * 1000;

export interface LoginAttemptLimit {
  isBlocked(username: string): boolean;
  recordFailure(username: string): void;
}

interface Window {
  startedAt: number;
  failures: number;
}

// In memory: it resets on restart and works within one instance (ADR-0002).
// A window starts at the first failure and lasts 15 minutes. A successful
// login does not reset it.
export function createLoginAttemptLimit(now: Clock): LoginAttemptLimit {
  // Keyed by the lowercase username, like the stored Worker username.
  // A new window is always inserted last, so the Map is ordered by start time.
  const windows = new Map<string, Window>();

  function hasEnded(window: Window, time: number): boolean {
    return time >= window.startedAt + WINDOW_MS;
  }

  // Drops ended windows, so unknown usernames do not fill the memory.
  function removeEndedWindows(time: number): void {
    for (const [key, window] of windows) {
      if (!hasEnded(window, time)) {
        return;
      }
      windows.delete(key);
    }
  }

  return {
    isBlocked(username) {
      const window = windows.get(username.toLowerCase());
      return (
        window !== undefined &&
        !hasEnded(window, now().getTime()) &&
        window.failures >= MAX_FAILED_LOGINS
      );
    },
    recordFailure(username) {
      const time = now().getTime();
      removeEndedWindows(time);
      const key = username.toLowerCase();
      const window = windows.get(key);
      if (window && !hasEnded(window, time)) {
        window.failures += 1;
        return;
      }
      windows.delete(key);
      windows.set(key, { startedAt: time, failures: 1 });
    },
  };
}
