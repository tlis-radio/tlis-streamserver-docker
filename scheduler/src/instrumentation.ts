// Runs once when the Next.js server starts: starts the Icecast listener poller.
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { startPoller } = await import('./lib/listeners');
  startPoller();
}
