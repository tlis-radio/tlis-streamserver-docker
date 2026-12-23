// SQLite schema (drizzle). After changing it run `npm run db:generate` to write a migration into ./drizzle.
//
//   users            everyone who logged in through the CMS (Directus); only id/name/role are kept
//   role_permissions which Directus roles may use the app (set by an admin on the settings screen)
//   tracks           files in the library volume: songs, jingles and recordings (with duration and last played time),
//                    and pictures and videos, which never go on air: they are material for clips (Strih)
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
//   (transcripts of the archive: see the Prepisovňa block at the end)
import { sqliteTable, text, integer, primaryKey, index, uniqueIndex, type AnySQLiteColumn } from 'drizzle-orm/sqlite-core';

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
  // recording = speech (podcast, talk show, news); image / video = material for clips, never played on air
  kind: text('kind', { enum: ['song', 'jingle', 'recording', 'episode', 'image', 'video'] }).notNull().default('song'),
  episodeId: text('episode_id'), // CMS episode this file is a copy of
  title: text('title').notNull(),
  artist: text('artist'),
  file: text('file').notNull().unique(), // path relative to the library folder
  folder: text('folder').notNull().default(''), // virtual library folder "Kordo/Chill" ('' = root); not the disk path
  tags: text('tags').notNull().default('[]'), // JSON array of lowercase tags
  genres: text('genres').notNull().default('[]'), // JSON array; from the file's tags on upload, editable
  durationSec: integer('duration_sec').notNull().default(0),
  explicit: integer('explicit', { mode: 'boolean' }).notNull().default(false), // plays only 22:00-06:00, see lib/explicit.ts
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
  // songs leave this many days after they were added (0 = never): out of the segment, or over to another one. See lib/expiry.ts
  expireDays: integer('expire_days').notNull().default(0),
  expireTo: integer('expire_to').references((): AnySQLiteColumn => segments.id, { onDelete: 'set null' }), // null = just out
  dupHidden: integer('dup_hidden', { mode: 'boolean' }).notNull().default(false), // not named when an upload is already in the library
  webHidden: integer('web_hidden', { mode: 'boolean' }).notNull().default(false), // its name is not shown on the website's player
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
  addedAt: integer('added_at').notNull().default(0), // ms; the age rule (segments.expire_days) counts from here
  viaFolder: text('via_folder'), // here because of this linked folder (segment_folders); null = added by hand
}, (t) => [primaryKey({ columns: [t.segmentId, t.trackId, t.role] })]);

// Library folders linked to a segment: every fitting track in the folder and its subfolders is in the segment.
// The tracks themselves are ordinary segment_tracks rows with via_folder set, kept in step by lib/folderSync.ts.
export const segmentFolders = sqliteTable('segment_folders', {
  segmentId: integer('segment_id').notNull().references(() => segments.id, { onDelete: 'cascade' }),
  folder: text('folder').notNull(),
  role: text('role', { enum: ['song', 'jingle'] }).notNull(),
  createdAt: integer('created_at').notNull(),
}, (t) => [primaryKey({ columns: [t.segmentId, t.folder, t.role] })]);

// Songs the age rule took out of a segment (or moved to another one). Also what keeps a linked folder from putting them back.
export const segmentExpired = sqliteTable('segment_expired', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  segmentId: integer('segment_id').notNull().references(() => segments.id, { onDelete: 'cascade' }),
  trackId: integer('track_id').notNull().references(() => tracks.id, { onDelete: 'cascade' }),
  toSegmentId: integer('to_segment_id').references(() => segments.id, { onDelete: 'set null' }),
  addedAt: integer('added_at').notNull(),
  at: integer('at').notNull(),
}, (t) => [index('segment_expired_segment').on(t.segmentId)]);

// Teasers: ads for events, mixed between songs of whatever is on air on that stream until their end date (lib/teasers.ts).
export const teasers = sqliteTable('teasers', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  stream: text('stream').notNull().references(() => streams.name, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  trackId: integer('track_id').notNull().references(() => tracks.id, { onDelete: 'cascade' }),
  jingleId: integer('jingle_id').references(() => tracks.id, { onDelete: 'set null' }), // played right before it
  startsAt: integer('starts_at'), // ms; null = right away
  endsAt: integer('ends_at').notNull(), // ms, end of the last day
  everyMin: integer('every_min').notNull().default(60), // at most once in this many minutes
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: integer('created_at').notNull(),
});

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
  share: integer('share').notNull().default(100), // % of the songs it takes when others overlap with it (lib/share.ts)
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
  teaserId: integer('teaser_id').references(() => teasers.id, { onDelete: 'set null' }), // kind teaser / teaser_jingle
  stream: text('stream').notNull().default('tlis'),
  occurrence: text('occurrence').notNull(), // "<ruleId>@<start ms>": one run of a rule; "default:<stream>@<ms>": one Default gap
  kind: text('kind', { enum: ['song', 'jingle', 'start_jingle', 'end_jingle', 'teaser_jingle', 'teaser'] }).notNull(),
  requestedAt: integer('requested_at').notNull(), // ms, when liquidsoap asked
  expectedStart: integer('expected_start').notNull(), // ms, our estimate (corrected by startedAt)
  durationSec: integer('duration_sec').notNull(),
  startedAt: integer('started_at'), // ms, reported by liquidsoap when it went on air
}, (t) => [index('play_log_occurrence').on(t.occurrence), index('play_log_stream').on(t.stream), index('play_log_teaser').on(t.teaserId)]);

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

// ---------- listeners of the stream on the website (reported by the site, see lib/webListens.ts) ----------
export const webListens = sqliteTable('web_listens', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  session: text('session').notNull(), // one-way code of the listener, made by the site
  anonymous: integer('anonymous', { mode: 'boolean' }).notNull(), // no cookie consent: a new code every day
  site: text('site').notNull(), // host the player ran on (tlis.sk, web-dev.vs03.tlis.sk)
  device: text('device', { enum: ['phone', 'tablet', 'computer'] }).notNull(),
  locale: text('locale').notNull(),
  stream: text('stream').notNull(),
  item: text('item').notNull(), // what was on air: "log:<play_log id>", "live:<start ms>" or "none"
  state: text('state', { enum: ['live', 'episode', 'music'] }).notNull(),
  title: text('title'), artist: text('artist'), segment: text('segment'), // as they were then
  trackId: integer('track_id').references(() => tracks.id, { onDelete: 'set null' }),
  segmentId: integer('segment_id').references(() => segments.id, { onDelete: 'set null' }),
  episodeId: text('episode_id'),
  startedAt: integer('started_at').notNull(), // ms, when this listener started hearing it
  lastSeen: integer('last_seen').notNull(),
  ms: integer('ms').notNull().default(0), // time really listened
  endsAt: integer('ends_at'), // ms, when the item itself ends (null = live or unknown)
  stopped: integer('stopped', { mode: 'boolean' }).notNull().default(false), // pressed pause or left the page during it
}, (t) => [index('web_listens_session').on(t.session), index('web_listens_seen').on(t.lastSeen)]);

export const webEvents = sqliteTable('web_events', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  at: integer('at').notNull(),
  session: text('session').notNull(),
  stream: text('stream').notNull(),
  site: text('site').notNull(),
  kind: text('kind', { enum: ['play', 'stop', 'error'] }).notNull(),
}, (t) => [index('web_events_at').on(t.at), index('web_events_session').on(t.session)]);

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

// ---------- Prepisovňa (transcripts of the archive, see lib/transcribe.ts) ----------
//   archive_episodes     every CMS episode that has audio (a mirror of the list only: id, title, show, length)
//   transcribe_queue     what the worker does next, in `position` order; the row stays while its episode is being worked on
//   transcripts          one per episode: state, model, how long the audio is, how much of it is speech, how long it took
//   transcript_sentences the text: one row per sentence with start/end, and every word with its own start/end
//   highlights           the best lines (jokes, punch lines, quotes) picked by people or agents, by time range
//   settings             small key/value store (paused, model, the workers seen)

export const archiveEpisodes = sqliteTable('archive_episodes', {
  id: text('id').primaryKey(), // CMS episode id
  title: text('title').notNull(),
  showTitle: text('show_title'),
  showSlug: text('show_slug'),
  date: text('date'), // as the CMS has it (ISO)
  audioId: text('audio_id').notNull(), // Directus file id
  durationSec: integer('duration_sec').notNull().default(0), // from the CMS, or estimated from the file size
  bytes: integer('bytes').notNull().default(0),
  highlightsAt: integer('highlights_at'), // when someone (a person or an agent) finished looking for highlights in it; null = not yet
  highlightsBy: text('highlights_by'), // display name
  syncedAt: integer('synced_at').notNull(),
});

export const transcribeQueue = sqliteTable('transcribe_queue', {
  episodeId: text('episode_id').primaryKey(),
  position: integer('position').notNull(),
  auto: integer('auto', { mode: 'boolean' }).notNull().default(false), // added by the curator itself to keep one waiting
  addedBy: text('added_by'), // display name
  addedAt: integer('added_at').notNull(),
  options: text('options'), // JSON { model?, vad?, speakers? }: this episode only, instead of the settings of the screen
});

export const transcripts = sqliteTable('transcripts', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  episodeId: text('episode_id').notNull().unique(),
  status: text('status', { enum: ['running', 'done', 'failed'] }).notNull(),
  model: text('model').notNull(),
  language: text('language').notNull().default('sk'),
  options: text('options'), // JSON { vad, speakers }: how it was transcribed
  durationSec: integer('duration_sec').notNull().default(0), // length of the audio
  speechSec: integer('speech_sec').notNull().default(0), // what was left after voice detection (the rest is music / silence)
  progressSec: integer('progress_sec').notNull().default(0), // how far into the audio the worker is
  workSec: integer('work_sec').notNull().default(0), // time spent transcribing (pauses not counted)
  words: integer('words').notNull().default(0),
  worker: text('worker'),
  error: text('error'),
  startedAt: integer('started_at').notNull(),
  updatedAt: integer('updated_at').notNull(), // last sign of life from the worker (its lease)
  finishedAt: integer('finished_at'),
  revision: integer('revision').notNull().default(0), // goes up with every correction of the text, so an open screen knows to reload
});

export const transcriptSentences = sqliteTable('transcript_sentences', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  transcriptId: integer('transcript_id').notNull().references(() => transcripts.id, { onDelete: 'cascade' }),
  idx: integer('idx').notNull(),
  startMs: integer('start_ms').notNull(),
  endMs: integer('end_ms').notNull(),
  text: text('text').notNull(),
  norm: text('norm').notNull(), // lowercase without diacritics, for search
  words: text('words').notNull(), // JSON [[word, startMs, endMs, confidence 0..100], …]
  speaker: text('speaker'), // S1, S2 … in the order they first speak; names are kept per episode in settings
  editedAt: integer('edited_at'), // set when a person or an agent corrected this sentence (text, words, speaker)
  editedBy: text('edited_by'), // display name
}, (t) => [uniqueIndex('transcript_sentences_key').on(t.transcriptId, t.idx)]);

export const highlights = sqliteTable('highlights', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  episodeId: text('episode_id').notNull(),
  startMs: integer('start_ms').notNull(),
  endMs: integer('end_ms').notNull(),
  text: text('text').notNull(),
  kind: text('kind', { enum: ['joke', 'punchline', 'quote', 'moment'] }).notNull().default('quote'),
  // new = just found, approved = worth a clip, used = a clip was made / published, rejected = not good after all
  status: text('status', { enum: ['new', 'approved', 'used', 'rejected'] }).notNull().default('new'),
  tags: text('tags').notNull().default('[]'), // JSON array of lowercase tags
  note: text('note'),
  createdBy: text('created_by'),
  createdByName: text('created_by_name'),
  createdAt: integer('created_at').notNull(),
}, (t) => [index('highlights_episode').on(t.episodeId)]);

export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});

// ---------- Strih (clips made in the editor container, see lib/clips.ts and ../editor) ----------
//
//   clip_projects   one saved project of the editor: which episode and which part of it, the template and every
//                   caption. `doc` is the whole project as the editor keeps it (JSON); the curator only stores it.
export const clipProjects = sqliteTable('clip_projects', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  episodeId: text('episode_id'),
  template: text('template').notNull(),
  doc: text('doc').notNull(),
  ownerId: text('owner_id'),
  ownerName: text('owner_name'),
  updatedByName: text('updated_by_name'),
  /** the last change came through an API key (an agent), not from someone in the editor */
  updatedByAgent: integer('updated_by_agent', { mode: 'boolean' }).notNull().default(false),
  /** virtual folder like the library's: "Relácie/Ranné", '' = top level. A folder exists while a project is in it. */
  folder: text('folder').notNull().default(''),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
}, (t) => [index('clip_projects_episode').on(t.episodeId), index('clip_projects_folder').on(t.folder)]);
