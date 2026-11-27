// Runs once when the Next.js server starts. Every container: diagnostics (traffic counts + heartbeat).
// Not in the playout container (it only answers liquidsoap, see middleware.ts): the Icecast listener poller and the
// hourly cleanup of old recordings.
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { startDiag } = await import('./lib/diag');
  startDiag();
  if (process.env.SCHEDULER_ROLE === 'playout') return;
  const { startPoller } = await import('./lib/listeners');
  const { startReplayCleanup } = await import('./lib/replay');
  startPoller();
  startReplayCleanup();
}
