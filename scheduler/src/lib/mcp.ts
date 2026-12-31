// MCP tools for agents. Every tool runs as the API key's owner with that user's permissions:
// they see everything a logged-in member sees, and change only what that member may change in the UI.
import { and, eq, inArray } from 'drizzle-orm';
import { db, schema } from '@/db';
import { HttpError, canEdit, type User } from './auth';
import { listSegments, loadSegment, assertCanEdit, canEditSegment, saveSegment, type SegmentInput, type SlotInput } from './segments';
import { ruleValues, type RuleInput } from './rules';
import { occurrences, liveRules, defaultPlays, splitAt } from './schedule';
import { pieces } from './share';
import { listenerStats } from './listeners';
import { webListenStats } from './webListens';
import { listStreams, streamNames, streamOf, streamsFor, assertCanProgram } from './streams';
import { listFolders, cleanPath, cleanTags, parseTags } from './folders';
import { loadTrack, patchTrack, type TrackPatch } from './tracks';
import { STAT_TOOLS } from './mcpStats';
import { changed, type Topic } from './changes';
import { TRANSCRIPT_TOOLS } from './mcpTranscripts';
import { CLIP_TOOLS } from './mcpClips';

type Json = Record<string, unknown>;
interface Tool { name: string; description: string; inputSchema: Json; run: (u: User, a: Json) => unknown | Promise<unknown> }

const num = { type: 'integer' };
const ids = { type: 'array', items: num };
const DAYS_HINT = 'ISO weekdays: 1 = Monday … 7 = Sunday';

const time = (ms: number | null | undefined) => (ms ? new Date(ms).toISOString() : null);
const segmentOut = (s: ReturnType<typeof listSegments>[number]) => ({
  id: s.id, name: s.name, color: s.color, isDefault: s.isDefault, owner: s.ownerName,
  jingleEvery: s.jingleEvery, startJingleId: s.startJingleId, endJingleId: s.endJingleId, songIds: s.songIds, jingleIds: s.jingleIds,
  ...(s.orderMode === 'sequence' && { type: 'zostava', afterLastSlot: s.seqLoop ? 'start_over' : 'stop', slots: s.slots }),
});
const ruleOut = (r: typeof schema.rules.$inferSelect) => ({
  id: r.id, segmentId: r.segmentId, stream: r.stream, name: r.name, repeat: r.repeat, days: JSON.parse(r.days) as number[], date: r.date,
  start: `${String(Math.floor(r.startMinute / 60)).padStart(2, '0')}:${String(r.startMinute % 60).padStart(2, '0')}`,
  lengthMin: r.lengthMin, priority: r.priority, share: r.share, expiresAt: time(r.expiresAt),
});
const ZOSTAVA_HINT = 'a segment whose slots play in a fixed order. A slot is { type: "segment", segmentId, pick: "song" | "jingle", count } '
  + '(count items from that normal segment, with its shuffle) or { type: "track", trackId } (one fixed file: song, jingle or recording). '
  + 'afterLastSlot "start_over" (default: loops, and continues where it stopped in its next block) or "stop" (plays once per block, '
  + 'then whatever is below it in the calendar plays). The segments\' own jingle settings do not apply inside a Zostava.';
const SLOTS_SCHEMA = {
  type: 'array',
  items: {
    type: 'object', required: ['type'],
    properties: { type: { type: 'string', enum: ['segment', 'track'] }, segmentId: num, pick: { type: 'string', enum: ['song', 'jingle'] }, count: num, trackId: num },
  },
};
const zostavaInput = (a: Json): Pick<SegmentInput, 'seqLoop' | 'slots'> => ({
  ...(a.afterLastSlot !== undefined && { seqLoop: a.afterLastSlot !== 'stop' }),
  ...(Array.isArray(a.slots) && { slots: a.slots as SlotInput[] }),
});
/** "07:30" → 450 */
const minutes = (v: unknown) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(v ?? ''));
  if (!m) throw new HttpError(400, 'start must be "HH:MM"');
  return Number(m[1]) * 60 + Number(m[2]);
};
function loadRule(id: unknown) {
  const r = db().select().from(schema.rules).where(eq(schema.rules.id, Number(id))).get();
  if (!r) throw new HttpError(404, `rule ${id} not found`);
  return r;
}
function ruleInput(a: Json, base?: ReturnType<typeof ruleOut>): RuleInput {
  return {
    segmentId: Number(a.segmentId ?? base?.segmentId), stream: (a.stream as string) ?? base?.stream, name: (a.name as string) ?? base?.name,
    repeat: ((a.repeat as string) ?? base?.repeat ?? 'weekly') as 'weekly' | 'once',
    days: (a.days as number[]) ?? base?.days, date: (a.date as string) ?? base?.date ?? null,
    startMinute: minutes(a.start ?? base?.start), lengthMin: Number(a.lengthMin ?? base?.lengthMin),
    priority: Number(a.priority ?? base?.priority ?? 1), share: Number(a.share ?? base?.share ?? 100),
    until: a.until !== undefined ? (a.until ? new Date(`${a.until}T23:59:59`).getTime() : null) : (base?.repeat === 'weekly' && base.expiresAt ? Date.parse(base.expiresAt) : null),
  };
}

export const TOOLS: Tool[] = [
  {
    name: 'whoami', description: 'Who this API key belongs to and what they may do.',
    inputSchema: { type: 'object', properties: {} },
    run: (u) => ({ id: u.id, name: u.name, role: u.roleName, admin: u.admin, manageAll: u.manageAll, streams: streamNames() }),
  },
  {
    name: 'list_streams', description: 'Streams (Icecast mountpoints). Each has its own calendar (rules.stream) and its own Default segment. The main one also carries live studio broadcasts.',
    inputSchema: { type: 'object', properties: {} },
    run: (u) => streamsFor(u).map((s) => ({ name: s.name, title: s.title, mount: `/stream/${s.name}.mp3`, defaultSegmentId: s.defaultSegmentId, main: s.isMain, youCanProgram: s.canProgram, youCanEditDefault: s.canEditDefault })),
  },
  {
    name: 'get_status', description: 'What is on air right now on every stream (rule/segment), and the last item the curator handed to the player.',
    inputSchema: { type: 'object', properties: {} },
    run: () => {
      const d = db();
      const onAir = streamNames().map((stream) => {
        const parts = splitAt(Date.now(), stream);
        const names = new Map(d.select({ id: schema.segments.id, name: schema.segments.name }).from(schema.segments).all().map((s) => [s.id, s.name]));
        const o = parts.reduce((x, y) => (y.pct > x.pct ? y : x)).o; // the biggest share
        const seg = o ? d.select({ name: schema.segments.name }).from(schema.segments).where(eq(schema.segments.id, o.segmentId)).get() : undefined;
        return { stream, segment: o ? seg?.name ?? null : 'Default', rule: o?.ruleName ?? null, priority: o?.priority ?? 0, until: time(o?.end),
          ...(parts.length > 1 && { split: parts.map((p) => ({ segment: p.o ? names.get(p.o.segmentId) ?? null : 'Default', percent: Math.round(p.pct) })) }) };
      });
      return { now: new Date().toISOString(), onAir };
    },
  },
  {
    name: 'list_segments', description: 'All segments (music blocks) with their song and jingle ids. The Default segment plays whenever no rule is on air.',
    inputSchema: { type: 'object', properties: {} },
    run: () => listSegments().filter((s) => s.kind === 'playlist').map(segmentOut),
  },
  {
    name: 'get_segment', description: 'One segment with its songs, jingles (titles, durations) and rules.',
    inputSchema: { type: 'object', properties: { id: num }, required: ['id'] },
    run: (u, a) => {
      const s = listSegments().find((x) => x.id === Number(a.id));
      if (!s) throw new HttpError(404, `segment ${a.id} not found`);
      const d = db();
      const all = [...s.songIds, ...s.jingleIds];
      const tracks = all.length ? d.select().from(schema.tracks).where(inArray(schema.tracks.id, all)).all() : [];
      const t = (id: number) => { const x = tracks.find((y) => y.id === id); return x && { id: x.id, title: x.title, artist: x.artist, durationSec: x.durationSec }; };
      return {
        ...segmentOut(s), editable: canEditSegment(u, s),
        songs: s.songIds.map(t).filter(Boolean), jingles: s.jingleIds.map(t).filter(Boolean),
        rules: d.select().from(schema.rules).where(eq(schema.rules.segmentId, s.id)).all().map(ruleOut),
      };
    },
  },
  {
    name: 'list_folders', description: 'Library folders (virtual, like a file browser) with how many tracks are inside (including subfolders).',
    inputSchema: { type: 'object', properties: {} },
    run: () => listFolders(),
  },
  {
    name: 'list_tracks',
    description: 'Tracks in the library. Filters: kind (song | jingle | recording = speech), folder (exact path, add recursive=true for subfolders too), genre, tag, search (title/artist).',
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['song', 'jingle', 'recording'] }, folder: { type: 'string' }, recursive: { type: 'boolean' },
        genre: { type: 'string' }, tag: { type: 'string' }, search: { type: 'string' }, limit: num,
      },
    },
    run: (_u, a) => {
      const q = String(a.search ?? '').toLowerCase();
      const folder = a.folder !== undefined ? cleanPath(a.folder) : undefined;
      const genre = String(a.genre ?? '').toLowerCase();
      const tag = a.tag ? cleanTags([a.tag])[0] : '';
      return db().select().from(schema.tracks).all()
        .filter((t) => (!a.kind || t.kind === a.kind)
          && (folder === undefined || t.folder === folder || (a.recursive && folder !== '' && t.folder.startsWith(`${folder}/`)) || (a.recursive && folder === ''))
          && (!genre || parseTags(t.genres).some((g) => g.toLowerCase() === genre))
          && (!tag || parseTags(t.tags).includes(tag))
          && (!q || `${t.title} ${t.artist ?? ''}`.toLowerCase().includes(q)))
        .slice(0, Math.min(Number(a.limit) || 200, 1000))
        .map((t) => ({ id: t.id, kind: t.kind, title: t.title, artist: t.artist, genres: parseTags(t.genres), folder: t.folder, tags: parseTags(t.tags), explicit: t.explicit, durationSec: t.durationSec, lastPlayedAt: time(t.lastPlayedAt) }));
    },
  },
  {
    name: 'update_track',
    description: 'Edit a track you uploaded (or any, with "manage all"): title, artist, genres (replaces the list), kind (song | jingle | recording), folder (path, created if missing), tags (replaces the list), explicit (true = plays only 22:00-06:00).',
    inputSchema: {
      type: 'object', required: ['id'],
      properties: {
        id: num, title: { type: 'string' }, artist: { type: 'string' }, genres: { type: 'array', items: { type: 'string' } }, kind: { type: 'string', enum: ['song', 'jingle', 'recording'] },
        folder: { type: 'string' }, tags: { type: 'array', items: { type: 'string' } }, explicit: { type: 'boolean' },
      },
    },
    run: (u, a) => {
      const { previewUrl: _p, ...out } = patchTrack(u, loadTrack(a.id), a as TrackPatch);
      return out;
    },
  },
  {
    name: 'create_segment',
    description: `Create a new segment owned by you. Then add songs with update_segment and a schedule with create_rule.
type "zostava" instead makes a Zostava: ${ZOSTAVA_HINT}`,
    inputSchema: {
      type: 'object', required: ['name'],
      properties: {
        name: { type: 'string' }, color: { type: 'string', description: '#rrggbb' }, jingleEvery: num, songIds: ids, jingleIds: ids,
        type: { type: 'string', enum: ['segment', 'zostava'] }, afterLastSlot: { type: 'string', enum: ['start_over', 'stop'] }, slots: SLOTS_SCHEMA,
      },
    },
    run: (u, a) => {
      const id = saveSegment(u, { ...(a as SegmentInput), orderMode: a.type === 'zostava' ? 'sequence' : 'shuffle', ...zostavaInput(a) });
      return segmentOut(listSegments().find((s) => s.id === id)!);
    },
  },
  {
    name: 'update_segment',
    description: 'Change a segment you may edit. songIds/jingleIds replace the lists; addSongIds/removeSongIds/addJingleIds/removeJingleIds change them. startJingleId/endJingleId: null to clear. A Zostava: slots (replaces all of them) and afterLastSlot.',
    inputSchema: {
      type: 'object', required: ['id'],
      properties: {
        id: num, name: { type: 'string' }, color: { type: 'string' }, jingleEvery: num,
        startJingleId: { type: ['integer', 'null'] }, endJingleId: { type: ['integer', 'null'] },
        songIds: ids, jingleIds: ids, addSongIds: ids, removeSongIds: ids, addJingleIds: ids, removeJingleIds: ids,
        afterLastSlot: { type: 'string', enum: ['start_over', 'stop'] }, slots: SLOTS_SCHEMA,
      },
    },
    run: (u, a) => {
      const s = loadSegment(Number(a.id));
      assertCanEdit(u, s);
      const cur = listSegments().find((x) => x.id === s.id)!;
      const merge = (base: number[], set?: unknown, add?: unknown, rm?: unknown) => {
        if (set === undefined && add === undefined && rm === undefined) return undefined;
        const out = new Set((set as number[] | undefined) ?? base);
        for (const id of (add as number[] | undefined) ?? []) out.add(id);
        for (const id of (rm as number[] | undefined) ?? []) out.delete(id);
        return [...out];
      };
      const input: SegmentInput = {
        name: a.name as string | undefined, color: a.color as string | undefined, jingleEvery: a.jingleEvery as number | undefined,
        startJingleId: a.startJingleId as number | null | undefined, endJingleId: a.endJingleId as number | null | undefined,
        songIds: merge(cur.songIds, a.songIds, a.addSongIds, a.removeSongIds),
        jingleIds: merge(cur.jingleIds, a.jingleIds, a.addJingleIds, a.removeJingleIds),
        ...(s.orderMode === 'sequence' && zostavaInput(a)),
      };
      if (s.isDefault) delete input.name;
      saveSegment(u, input, s.id);
      return segmentOut(listSegments().find((x) => x.id === s.id)!);
    },
  },
  {
    name: 'delete_segment', description: 'Delete a segment you may edit, with its rules. The Default segment cannot be deleted.',
    inputSchema: { type: 'object', properties: { id: num }, required: ['id'] },
    run: (u, a) => {
      const s = loadSegment(Number(a.id));
      if (s.isDefault) throw new HttpError(400, 'Default cannot be deleted');
      assertCanEdit(u, s);
      db().delete(schema.segments).where(eq(schema.segments.id, s.id)).run();
      return { deleted: s.id };
    },
  },
  {
    name: 'list_rules', description: 'Schedule rules (when segments play). Optional filter by segmentId or stream.',
    inputSchema: { type: 'object', properties: { segmentId: num, stream: { type: 'string' } } },
    run: (_u, a) => db().select().from(schema.rules).all()
      .filter((r) => (!a.segmentId || r.segmentId === Number(a.segmentId)) && (!a.stream || r.stream === a.stream)).map(ruleOut),
  },
  {
    name: 'create_rule',
    description: `Schedule a segment. repeat "weekly" needs days (${DAYS_HINT}); "once" needs date (YYYY-MM-DD) and expires when it ends. start "HH:MM" local time (Europe/Bratislava), lengthMin minutes, priority ≥ 1 (higher wins on overlap; Default is 0). share: 5-100, default 100 = percent of the songs it takes while others overlap with it; the highest priority takes its share first, the rest goes to what is below. until: optional YYYY-MM-DD end for weekly rules.`,
    inputSchema: {
      type: 'object', required: ['segmentId', 'start', 'lengthMin'],
      properties: {
        segmentId: num, name: { type: 'string' }, stream: { type: 'string' }, repeat: { type: 'string', enum: ['weekly', 'once'] },
        days: { type: 'array', items: { type: 'integer', minimum: 1, maximum: 7 } }, date: { type: 'string' },
        start: { type: 'string' }, lengthMin: num, priority: num, share: num, until: { type: 'string' },
      },
    },
    run: (u, a) => {
      const v = ruleValues(ruleInput(a));
      const s = loadSegment(v.segmentId);
      if (s.isDefault) throw new HttpError(400, 'Default plays all the time, it has no rules');
      assertCanEdit(u, s);
      assertCanProgram(u, v.stream);
      return ruleOut(db().insert(schema.rules).values({ ...v, createdBy: u.id, createdAt: Date.now() }).returning().get());
    },
  },
  {
    name: 'update_rule', description: 'Change a rule of a segment you may edit. Only the given fields change (same fields as create_rule).',
    inputSchema: {
      type: 'object', required: ['id'],
      properties: {
        id: num, name: { type: 'string' }, stream: { type: 'string' }, repeat: { type: 'string', enum: ['weekly', 'once'] },
        days: { type: 'array', items: num }, date: { type: 'string' }, start: { type: 'string' }, lengthMin: num, priority: num, share: num, until: { type: ['string', 'null'] },
      },
    },
    run: (u, a) => {
      const r = loadRule(a.id);
      assertCanEdit(u, loadSegment(r.segmentId));
      const v = ruleValues(ruleInput({ ...a, segmentId: r.segmentId }, ruleOut(r)));
      assertCanProgram(u, r.stream);
      assertCanProgram(u, v.stream);
      return ruleOut(db().update(schema.rules).set(v).where(eq(schema.rules.id, r.id)).returning().get());
    },
  },
  {
    name: 'delete_rule', description: 'Delete a rule of a segment you may edit.',
    inputSchema: { type: 'object', properties: { id: num }, required: ['id'] },
    run: (u, a) => {
      const r = loadRule(a.id);
      assertCanEdit(u, loadSegment(r.segmentId));
      assertCanProgram(u, r.stream);
      db().delete(schema.rules).where(eq(schema.rules.id, r.id)).run();
      return { deleted: r.id };
    },
  },
  {
    name: 'get_calendar', description: 'What plays when: rule occurrences between from and to (ISO dates, default: next 7 days, max 42 days) and the pieces actually on air after priorities. Pieces at the same time share the air: percent = share of the songs. Gaps are Default.',
    inputSchema: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' }, stream: { type: 'string' } } },
    run: (_u, a) => {
      const from = a.from ? Date.parse(String(a.from)) : Date.now();
      const to = Math.min(a.to ? Date.parse(String(a.to)) : from + 7 * 86_400_000, from + 42 * 86_400_000);
      if (Number.isNaN(from) || Number.isNaN(to)) throw new HttpError(400, 'from/to must be ISO dates');
      const segs = new Map(listSegments().map((s) => [s.id, s.name]));
      const stream = streamOf(a.stream as string);
      const list = occurrences(liveRules(stream, from), from, to);
      const onAir = pieces(list, from, to, defaultPlays(stream)).flatMap((p) => p.parts.map(({ o, pct }) => ({
        segment: o ? segs.get(o.segmentId) ?? '?' : 'Default', rule: o?.ruleName ?? null, priority: o?.priority ?? 0, ...(p.parts.length > 1 && { percent: Math.round(pct) }),
        start: new Date(p.start).toISOString(), end: new Date(p.end).toISOString(),
      })));
      return { stream: streamOf(a.stream as string), onAir };
    },
  },
  {
    name: 'get_listener_stats',
    description: 'Listener statistics for the last N days (1–90): live listeners, humans over time, per day (unique, hours, average, peak, bots), per segment, detected bots. IPs are masked unless your role may see them. offNow and off in the series = people connected who are not on the website (radio apps, the mp3 address). web = listeners of the stream on the website: now, unique, hours, plays, failed starts, and per song / show and per blok how many heard it, for how long and how many switched off during it (left).',
    inputSchema: { type: 'object', properties: { days: num } },
    run: (u, a) => {
      const s = listenerStats({ days: Math.min(90, Math.max(1, Number(a.days) || 1)), fullIps: u.viewIps });
      return {
        live: s.live.map((l) => ({ ...l, since: time(l.since) })),
        daily: s.daily.map((x) => ({ ...x, day: new Date(x.day).toISOString().slice(0, 10) })),
        segments: s.segments, bots: s.bots.map((b) => ({ ...b, lastSeen: time(b.lastSeen) })),
        series: s.series.map((p) => ({ at: time(p.at), humans: p.humans, total: p.total })),
        web: webListenStats(Math.min(90, Math.max(1, Number(a.days) || 1))),
      };
    },
  },
  // one read tool per screen: studio, system status, play history, website statistics (mcpStats.ts)
  ...STAT_TOOLS,
  // Prepisovňa: transcripts of the archive and highlights (mcpTranscripts.ts)
  ...TRANSCRIPT_TOOLS,
  // Strih: clip projects, edited live (mcpClips.ts)
  ...CLIP_TOOLS,
];

export const INSTRUCTIONS = `TLIS Kurátor: plans what the TLIS radio stream plays.
Segments are named sets of songs and jingles (a Zostava instead plays slots in a fixed order, see create_segment). Rules say when a segment plays (days, start time, length, weekly or once, priority).
The Default segment plays whenever no rule is on air. On overlap the higher priority wins, or takes only its share (percent of the songs) and leaves the rest to what is below; the current song always finishes.
Times are local (Europe/Bratislava). You act as the API key's owner and can only edit what they can edit.
Everything a person sees on any screen can be read: get_studio (live now), get_system_status / get_infrastructure / get_request_log / get_errors
(health of the system), get_listener_stats (Icecast), get_play_history, and the website statistics from the CMS: get_radio_overview,
get_show_stats, list_shows, get_show, get_episode_stats, get_web_listeners, get_listener_history, get_shares, get_web_live_stats,
and get_site_visits (visitors of tlis.sk from Umami: sources, pages, funnels, people coming back).
In those: a START is someone pressing play; a LISTEN is a start that lasted 5 minutes (or a third of a shorter episode).
"Web" means the public site tlis.sk, never the curator.
The archive is being transcribed (Prepisovňa): list_transcripts, get_transcript and search_transcripts read the text with times;
retranscribe queues episodes again with other settings (list_transcripts shows which transcripts look wrong);
relabel_speakers only decides again who says what, for a given number of people (cheap: the text stays). S0 is the station's jingle, never a person.
A finished transcript can be corrected. Every word has its own start and end and corrections must keep that true: update_transcript_sentence fixes
spelling or the speaker, replace_transcript_words adds / removes / changes words inside the time of the words they replace (nothing around them moves),
set_transcript_speaker, split_transcript_sentence, merge_transcript_sentences, insert_transcript_sentence, delete_transcript_sentences fix the rest.
Sentences are addressed by idx and are renumbered after an insert, split, merge or delete: read the transcript again between such edits.
list_highlights / add_highlight / update_highlight keep the best lines (jokes, punch lines, quotes) for clips, each with a status and tags;
mark_highlights_extracted records that an episode has been gone through.
Strih is the clip editor (1080×1920 reels): list_clip_projects / list_clip_folders / get_clip_project read projects, create_clip_project makes one, duplicate_clip_project copies one,
edit_clip_project changes it by small edits (tracks, items, captions), update_clip_project renames, moves or replaces it, move_clip_projects and
rename_clip_folder file projects into folders. Every change is saved at once and shows live to whoever has the project open in the editor.
To upload audio, POST the raw file to /api/tracks?kind=song|jingle|recording&name=<file name> with the same Bearer key.`;

export async function callTool(u: User, name: string, args: Json) {
  const t = TOOLS.find((x) => x.name === name);
  if (!t) throw new HttpError(404, `unknown tool ${name}`);
  const out = await t.run(u, args ?? {});
  const topic: Topic | null = /^(create|update|delete)_segment$/.test(name) ? 'segments' : /^(create|update|delete)_rule$/.test(name) ? 'calendar' : /^(update_track|import_media)$/.test(name) ? 'library' : null;
  if (topic) changed([topic]);
  return out;
}

// keep the unused-import checker quiet for helpers some tools may need later
void and;
