// Runs once when the Next.js server starts: the Icecast listener poller and the hourly cleanup of old recordings.
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { startPoller } = await import('./lib/listeners');
  const { startReplayCleanup } = await import('./lib/replay');
  startPoller();
  startReplayCleanup();
}
