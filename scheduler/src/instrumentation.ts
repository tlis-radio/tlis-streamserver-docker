// Runs once when the Next.js server starts: the Icecast listener poller and the hourly cleanup of old recordings.
// Not in the playout container: it only answers liquidsoap (see middleware.ts).
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  if (process.env.SCHEDULER_ROLE === 'playout') return;
  const { startPoller } = await import('./lib/listeners');
  const { startReplayCleanup } = await import('./lib/replay');
  startPoller();
  startReplayCleanup();
}
