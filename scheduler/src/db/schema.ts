// SQLite schema (drizzle). After changing it run `npm run db:generate` to write a migration into ./drizzle.
//
//   users            everyone who logged in through the CMS (Directus); only id/name/role are kept
//   role_permissions which Directus roles may use the app (set by an admin on the settings screen)
//   tracks           audio files in the library volume: songs and jingles, with duration and last played time
//   segments         a named block of music, e.g. "Chill Music": its songs, its jingles, start/end jingle, jingle ratio.
//                    One of them is the Default (is_default): it runs 24/7 below every rule.
//                    kind = playlist (the normal one) | single (one file from start to end, made by dropping a track or a CMS
//                    episode on the calendar; hidden from the Segments screen) | live (calendar marker: which episode the
//                    studio broadcast is; plays nothing)
//   sequence_slots   the slots of a Zostava (order_mode = sequence): segment picks or fixed files, in order
//   segment_tracks   which tracks belong to a segment (role = song | jingle); `position` is unused for now
//                    (shuffle only) but kept so a "play in order" mode can be added without a migration of the data
//   rules            when a segment plays: days + start time + length + repeat (weekly | once) + priority
//   play_log         every item the scheduler handed to liquidsoap, and when it actually started
import { sqliteTable, text, integer, primaryKey, index, uniqueIndex } from 'drizzle-orm/sqlite-core';

export const users = sqliteTable('users', {
  id: text('id').primaryKey(), // Directus user id
  name: text('name').notNull(),
  email: text('email'),
  roleId: text('role_id'),
  isAdmin: integer('is_admin', { mode: 'boolean' }).notNull().default(false), // Directus admin at last login (used for API keys)
  lastSeen: integer('last_seen').notNull(), // ms
});

// one personal API key per user, for agents (MCP at /api/mcp) and scripts; acts with that user's permissions.
// Only the sha256 is stored; the key itself is shown once when it's created.
export const apiKeys = sqliteTable('api_keys', {
  userId: text('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  keyHash: text('key_hash').notNull().unique(),
  prefix: text('prefix').notNull(), // first characters, to recognise the key in the UI
  createdAt: integer('created_at').notNull(),
  lastUsedAt: integer('last_used_at'),
});

export const rolePermissions = sqliteTable('role_permissions', {
  roleId: text('role_id').primaryKey(), // Directus role id
  roleName: text('role_name').notNull(),
  allowed: integer('allowed', { mode: 'boolean' }).notNull().default(false), // may log in and manage own segments
  manageAll: integer('manage_all', { mode: 'boolean' }).notNull().default(false), // may edit everyone's segments/rules/tracks
  viewIps: integer('view_ips', { mode: 'boolean' }).notNull().default(false), // sees full listener IPs (others see 1.2.3.x)
});

export const tracks = sqliteTable('tracks', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  // 'episode' = a temporary copy of a CMS episode, fetched to be played once; never listed in the library
  kind: text('kind', { enum: ['song', 'jingle', 'recording', 'episode'] }).notNull().default('song'), // recording = speech (podcast, talk show, news)
  episodeId: text('episode_id'), // CMS episode this file is a copy of
  title: text('title').notNull(),
  artist: text('artist'),
  file: text('file').notNull().unique(), // path relative to the library folder
  folder: text('folder').notNull().default(''), // virtual library folder "Kordo/Chill" ('' = root); not the disk path
  tags: text('tags').notNull().default('[]'), // JSON array of lowercase tags
  genres: text('genres').notNull().default('[]'), // JSON array; from the file's tags on upload, editable
  durationSec: integer('duration_sec').notNull().default(0),
  lastPlayedAt: integer('last_played_at'), // ms, set when the scheduler hands it out; drives the shuffle buckets
  uploadedBy: text('uploaded_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: integer('created_at').notNull(),
});

export const segments = sqliteTable('segments', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  color: text('color').notNull().default('#96120f'),
  ownerId: text('owner_id').references(() => users.id, { onDelete: 'set null' }),
  // exactly one row: the 24/7 default that plays whenever no rule is on air (no rules, lowest priority, can't be deleted)
  isDefault: integer('is_default', { mode: 'boolean' }).notNull().default(false),
  kind: text('kind', { enum: ['playlist', 'single', 'live'] }).notNull().default('playlist'),
  trackId: integer('track_id').references(() => tracks.id, { onDelete: 'set null' }), // single: the file it plays
  episodeId: text('episode_id'), // single / live: the CMS episode it is, for the website's "now playing"
  // shuffle = a normal segment (random songs + its jingles); sequence = a "Zostava": its slots (sequence_slots) in a fixed order
  orderMode: text('order_mode', { enum: ['shuffle', 'sequence'] }).notNull().default('shuffle'),
  seqLoop: integer('seq_loop', { mode: 'boolean' }).notNull().default(true), // sequence: after the last slot start over (true) or stop
  seqState: text('seq_state'), // sequence: JSON { occ, pos, n } = which occurrence, which slot, how many items of that slot played
  jingleEvery: integer('jingle_every').notNull().default(3), // one jingle after every N songs; 0 = none
  startJingleId: integer('start_jingle_id').references(() => tracks.id, { onDelete: 'set null' }),
  endJingleId: integer('end_jingle_id').references(() => tracks.id, { onDelete: 'set null' }),
  createdAt: integer('created_at').notNull(),
});

// Library folders (virtual, like a file browser). A folder exists if a track is in it or it has a row here
// (so empty folders survive). Paths use "/" and never start or end with it.
export const folders = sqliteTable('folders', {
  path: text('path').primaryKey(),
  createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: integer('created_at').notNull(),
});

// A stream = one Icecast mountpoint (/<name>.mp3) with its own calendar (rules.stream = name) and its own Default
// segment that fills every gap. The main stream (tlis) is the one the studio broadcasts into.
// Liquidsoap picks new streams up without a restart.
export const streams = sqliteTable('streams', {
  name: text('name').primaryKey(), // slug, also the mount name
  title: text('title').notNull(),
  defaultSegmentId: integer('default_segment_id').notNull().references(() => segments.id),
  isMain: integer('is_main', { mode: 'boolean' }).notNull().default(false),
  createdAt: integer('created_at').notNull(),
});

// Which Directus roles may program a mountpoint (add/edit rules on it, edit its Default). No rows = open: every role
// with access may add rules there, and only "manage all" edits its Default. Admins / "manage all" always may.
export const streamRoles = sqliteTable('stream_roles', {
  stream: text('stream').notNull().references(() => streams.name, { onDelete: 'cascade' }),
  roleId: text('role_id').notNull(),
}, (t) => [primaryKey({ columns: [t.stream, t.roleId] })]);

// The slots of a Zostava (segment with order_mode = sequence), played in `position` order:
//   segment  `count` items picked from another segment's songs (pick = song) or jingles (pick = jingle), with its shuffle
//   track    one fixed file (song, jingle or recording)
// A deleted segment or track takes its slots with it.
export const sequenceSlots = sqliteTable('sequence_slots', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  sequenceId: integer('sequence_id').notNull().references(() => segments.id, { onDelete: 'cascade' }),
  position: integer('position').notNull(),
  type: text('type', { enum: ['segment', 'track'] }).notNull(),
  segmentId: integer('segment_id').references(() => segments.id, { onDelete: 'cascade' }),
  pick: text('pick', { enum: ['song', 'jingle'] }).notNull().default('song'),
  count: integer('count').notNull().default(1),
  trackId: integer('track_id').references(() => tracks.id, { onDelete: 'cascade' }),
}, (t) => [index('sequence_slots_seq').on(t.sequenceId)]);

export const segmentTracks = sqliteTable('segment_tracks', {
  segmentId: integer('segment_id').notNull().references(() => segments.id, { onDelete: 'cascade' }),
  trackId: integer('track_id').notNull().references(() => tracks.id, { onDelete: 'cascade' }),
  role: text('role', { enum: ['song', 'jingle'] }).notNull(),
  position: integer('position').notNull().default(0),
}, (t) => [primaryKey({ columns: [t.segmentId, t.trackId, t.role] })]);

export const rules = sqliteTable('rules', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  segmentId: integer('segment_id').notNull().references(() => segments.id, { onDelete: 'cascade' }),
  name: text('name').notNull(), // e.g. "MORNING"
  stream: text('stream').notNull().default('tlis'), // which channel's calendar (lib/streams.ts)
  days: text('days').notNull().default('[]'), // JSON array of ISO weekdays 1 = Mon .. 7 = Sun (weekly rules)
  date: text('date'), // YYYY-MM-DD (once rules)
  startMinute: integer('start_minute').notNull(), // minutes after local midnight, 420 = 07:00
  lengthMin: integer('length_min').notNull(),
  repeat: text('repeat', { enum: ['weekly', 'once'] }).notNull().default('weekly'),
  priority: integer('priority').notNull().default(1), // higher wins when rules overlap (playlists 1..999, a single is always 1000)
  punctual: integer('punctual', { mode: 'boolean' }).notNull().default(true), // single: cut the playing song and start exactly on time
  expiresAt: integer('expires_at'), // ms; once rules: their end, weekly rules: optional "until"
  createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: integer('created_at').notNull(),
});

export const playLog = sqliteTable('play_log', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  trackId: integer('track_id').references(() => tracks.id, { onDelete: 'set null' }),
  segmentId: integer('segment_id').references(() => segments.id, { onDelete: 'set null' }),
  ruleId: integer('rule_id').references(() => rules.id, { onDelete: 'set null' }),
  stream: text('stream').notNull().default('tlis'),
  occurrence: text('occurrence').notNull(), // "<ruleId>@<start ms>": one run of a rule; "default:<stream>@<ms>": one Default gap
  kind: text('kind', { enum: ['song', 'jingle', 'start_jingle', 'end_jingle'] }).notNull(),
  requestedAt: integer('requested_at').notNull(), // ms, when liquidsoap asked
  expectedStart: integer('expected_start').notNull(), // ms, our estimate (corrected by startedAt)
  durationSec: integer('duration_sec').notNull(),
  startedAt: integer('started_at'), // ms, reported by liquidsoap when it went on air
}, (t) => [index('play_log_occurrence').on(t.occurrence), index('play_log_stream').on(t.stream)]);

// When the studio (or the outside-broadcast input) was really connected, as reported by liquidsoap every few seconds.
// This is what "live" means everywhere: the calendar's Live blocks only say which episode it is.
export const liveSessions = sqliteTable('live_sessions', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  input: text('input', { enum: ['studio', 'extra'] }).notNull(),
  startedAt: integer('started_at').notNull(),
  lastSeen: integer('last_seen').notNull(),
  endedAt: integer('ended_at'),
}, (t) => [index('live_sessions_started').on(t.startedAt)]);

// Hours the station is authorised to air shows (live or pre-recorded), per weekday. Advice only: the calendar tints
// them and flags a show placed outside. Edited by admins in Settings.
export const broadcastWindows = sqliteTable('broadcast_windows', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  day: integer('day').notNull(), // ISO weekday 1 = Mon .. 7 = Sun
  startMinute: integer('start_minute').notNull(),
  endMinute: integer('end_minute').notNull(),
});

// ---------- listener statistics (polled from Icecast /admin/listclients) ----------
//   listeners          one row per IP + user agent ("fingerprint"); reconnects of the same client land on the same row,
//                      which is what makes the 20-minute-reconnect bots visible as one long-lived listener
//   listener_sessions  one row per Icecast connection (Icecast's client id), with first/last time we saw it
//   listener_samples   one row per poll and mount: how many connections / how many of them humans, and the segment on air

export const listeners = sqliteTable('listeners', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  fingerprint: text('fingerprint').notNull().unique(), // sha256(ip + "\n" + user agent), first 32 hex
  ip: text('ip').notNull(),
  userAgent: text('user_agent').notNull(),
  firstSeen: integer('first_seen').notNull(),
  lastSeen: integer('last_seen').notNull(),
  totalSec: integer('total_sec').notNull().default(0),
  sessions: integer('sessions').notNull().default(0),
  isBot: integer('is_bot', { mode: 'boolean' }).notNull().default(false), // heuristic result (see lib/listeners.ts)
  botReason: text('bot_reason'),
  override: text('override', { enum: ['human', 'bot'] }), // admin's manual verdict wins over the heuristic
}, (t) => [index('listeners_ip').on(t.ip)]);

export const listenerSessions = sqliteTable('listener_sessions', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  listenerId: integer('listener_id').notNull().references(() => listeners.id, { onDelete: 'cascade' }),
  icecastId: text('icecast_id').notNull(),
  mount: text('mount').notNull(),
  startedAt: integer('started_at').notNull(), // ms, now - Icecast's "Connected" seconds at first sight
  lastSeen: integer('last_seen').notNull(),
  endedAt: integer('ended_at'), // set when it disappears from the client list
}, (t) => [index('sessions_open').on(t.endedAt), index('sessions_listener').on(t.listenerId), index('sessions_started').on(t.startedAt)]);

export const listenerSamples = sqliteTable('listener_samples', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  at: integer('at').notNull(),
  mount: text('mount').notNull(),
  total: integer('total').notNull(),
  humans: integer('humans').notNull(),
  segment: text('segment'), // scheduler segment on air (null = studio / not from the scheduler)
}, (t) => [index('samples_at').on(t.at)]);

// ---------- diagnostics (Nastavenia › Diagnostika, see lib/diag.ts) ----------
//   diag_traffic     requests per hour: who called whom (liquidsoap → playout, UI → web, web → icecast / CMS …)
//   diag_problems    only the failures, one row per repeating problem (count + first/last time)
//   diag_heartbeats  one row per curator container: alive, memory, CPU, event-loop lag, when each caller was last seen

export const diagTraffic = sqliteTable('diag_traffic', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  hour: integer('hour').notNull(), // ms, start of the hour
  container: text('container').notNull(), // playout | web | all
  link: text('link').notNull(), // liquidsoap | ui | website | agent | icecast | cms
  endpoint: text('endpoint').notNull(), // normalised path, ids replaced by :id
  user: text('user').notNull().default(''), // display name of the logged-in user / API key owner, '' = none
  count: integer('count').notNull().default(0),
  errors: integer('errors').notNull().default(0),
  totalMs: integer('total_ms').notNull().default(0),
  maxMs: integer('max_ms').notNull().default(0),
}, (t) => [uniqueIndex('diag_traffic_key').on(t.hour, t.container, t.link, t.endpoint, t.user), index('diag_traffic_hour').on(t.hour)]);

export const diagProblems = sqliteTable('diag_problems', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  container: text('container').notNull(),
  link: text('link').notNull(),
  message: text('message').notNull(),
  detail: text('detail'),
  count: integer('count').notNull().default(1),
  firstAt: integer('first_at').notNull(),
  lastAt: integer('last_at').notNull(),
}, (t) => [index('diag_problems_last').on(t.lastAt)]);

export const diagHeartbeats = sqliteTable('diag_heartbeats', {
  container: text('container').primaryKey(),
  startedAt: integer('started_at').notNull(),
  lastSeen: integer('last_seen').notNull(),
  rssMb: integer('rss_mb').notNull(),
  cpuPct: integer('cpu_pct').notNull(),
  lagMs: integer('lag_ms').notNull(), // event-loop delay p99 over the last interval: >100 ms = the process is choking
  lastCall: text('last_call').notNull().default('{}'), // JSON { link: ms } of the last incoming/outgoing call per link
});
