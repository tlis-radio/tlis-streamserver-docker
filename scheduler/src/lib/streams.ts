// Streams (channels). Each stream has its own calendar (rules.stream) and its own Icecast mount /<name>.mp3,
// reachable publicly as https://curator.tlis.sk/stream/<name>.mp3. The Default segment is shared by all streams.
// STREAMS="tlis,chill" → two channels; liquidsoap asks /api/liquidsoap/next?stream=<name> per channel.
export const STREAMS = (process.env.STREAMS ?? 'tlis').split(',').map((s) => s.trim()).filter((s) => /^[a-z0-9_-]+$/.test(s));
export const DEFAULT_STREAM = STREAMS[0] ?? 'tlis';
export const streamOf = (s: string | null | undefined) => (s && STREAMS.includes(s) ? s : DEFAULT_STREAM);
