# TLIS Kurátor (scheduler)

Web app on **curator.tlis.sk** where TLIS members plan what the stream plays. Liquidsoap stays the playback
engine; the curator decides *what* and *when*.

- **Login**: TLIS CMS (Directus) account, same as tlis.sk/dashboard and Radio Ralley.
- **Permissions** (screen *Nastavenia*, per Directus role; Directus admins may do everything):
  - *Prístup*: upload and manage your own tracks and segments.
  - *Upravuje všetko*: everyone's segments, tracks and Defaults, and create/delete mountpoints.
  - *Vidí IP*: full listener IPs (others see `1.2.3.x`).
  - per mountpoint: which roles may program it (rules on it, its Default). No role ticked = open: everyone with
    access adds rules there, only managers edit its Default.
- **Storage**: one volume (`/data`): `scheduler.sqlite` + `library/` (uploaded audio). Liquidsoap mounts the same
  volume read-only at the same path.

## Layers

```
 browser ──► curator.tlis.sk           Next.js (UI + API)  ──► SQLite on /data
              │   ▲ /api/liquidsoap/next, /played (SCHEDULER_TOKEN)
              ▼   │
         liquidsoap  ──► icecast ──► curator.tlis.sk/stream/<stream>.mp3
              ▲ studio (harbor :8100)          │ /admin/listclients every 30 s
                                               └──► listener statistics
```

## How it decides

- **Segment** (*Blok* in the UI) = named set of songs + its own jingles, *jingle every N songs*, optional *start* and *end* jingle.
- **Zostava** = a segment whose **slots** play in a fixed order: *N songs (or a jingle) from a segment* (that
  segment's shuffle) or *one fixed file*. E.g. 1 from Novinky, 1 from Ado mix, a jingle, the news, repeat. After the
  last slot it either *starts over* (and continues where it stopped in its next block) or *stops* (plays once per
  block, then the layer below plays: a DJ set or a pre-recorded event). The segments' own jingle settings don't apply
  inside it. Scheduled with the same rules as any segment.
- Library files are **songs** (music), **jingles** or **recordings** (speech: podcast, talk show, news). A segment's
  song pool takes songs and recordings.
- **Rule** = when a segment plays: `DAYS` + `TIME` + `LENGTH` + `REPEAT` (weekly / once) + `PRIORITY`.
  Several rules per segment. A once-rule expires when it ends.
- **Default** segment: every mountpoint has its own, it runs 24/7 at priority 0, has no rules and isn't drawn in
  the calendar. Every gap between rules on that mountpoint is its Default.
- Overlaps: the highest priority wins (tie → the newer rule). E.g. *Chill* every Monday 7:00–9:00 at P1 and a
  one-off *Hard music* Monday 7:30 at P10: hard music takes over at 7:30, chill comes back after it.
- **Share**: a rule can take only a part of the songs (`rules.share`, 5–100 %, `lib/share.ts`). The highest priority takes
  its share first, what is left goes to the layers below, spread evenly. The lowest layer is the host: only its jingles play.
- **Duplicates**: an upload is compared with the library by artist + title (`lib/duplicates.ts`); the person picks the
  existing track or keeps the new one.
- Layers on air: outside broadcast (`/extra.mp3`) > studio live (`/studio.mp3`, liquidsoap harbor) > curator >
  an offline tone (only if the curator is down or a Default is empty).
- The current song always finishes; a segment can overrun by up to one song.
- When a segment stops being on air, its **end jingle** plays once after its last song; a new segment starts with
  its **start jingle**.
- **Shuffle**: never-played tracks first, otherwise a random pick from the least recently played half
  (picking strictly the oldest would freeze one shuffle into a fixed order).
- **Explicit** tracks play only 22:00–06:00 (`lib/explicit.ts`), everywhere: shuffle, Zostava, single files.
- **Linked folders** (`segment_folders`): every track in the folder is in the segment; synced after each library change.
- **Age rule**: songs leave a segment `expireDays` after they were added, out or into `expireTo` (checked every minute,
  log in `segment_expired`).
- **Teasers** (per mountpoint): jingle + ad between two songs, at most once per `everyMin`, until the end date. Never
  around a single file or inside a play-once Zostava.
- **Live sync**: `/api/events` tells open screens which part changed (`lib/changes.ts`, `ui/live.ts`).
- Liquidsoap asks one item ahead; the curator estimates when that item starts from the previous item's
  duration, and liquidsoap reports the real start (`on_track`).

## Mountpoints (streams)

Mountpoints live in the database (`streams`): each one is an Icecast mount `/<name>.mp3` (public at
`curator.tlis.sk/stream/<name>.mp3`) with its own calendar (`rules.stream`) and its own Default. The main one
(`tlis`) also carries the live studio; the legacy mirrors (`/studio.mp3`, `/tlis-private.mp3`, `/tlis_unprocessed.mp3`)
are gone. Managers create/delete mountpoints on the *Mountpointy* screen; liquidsoap polls
`/api/liquidsoap/streams` every 30 s and starts/stops an output per extra mountpoint, no restart needed.

UI structure: *Mountpointy › <mountpoint> › Kalendár | Bloky | Teasery*, plus *Knižnica*, *Poslucháči*, *Agenti (MCP)*,
*Nastavenia*. The location is in the URL hash (`#/m/tlis/calendar`).

## Library

A file browser: virtual folders (shared, nested, e.g. `Didi/Chill`), a **genre** per track (read from the file's
tags on upload, editable) and free **tags**. Drop files anywhere to upload into the current folder, drag rows onto a
folder to move them, select several for bulk move / genre / tag / delete, play a preview (starts a third into the
song). In a segment you can add single tracks by search (title, artist, genre, folder, #tag), a whole folder or a
whole genre, and drop new files straight in.

## Agents (MCP)

Every user can create one personal API key (*Agenti (MCP)* screen; stored only as a hash, shown once). An agent
connected to `https://curator.tlis.sk/api/mcp` (MCP Streamable HTTP, `Authorization: Bearer tlk_…`) acts as that
user with their current permissions: it sees what they see, curates their segments and rules, and reads statistics.
The same key works on the REST API (e.g. `POST /api/tracks` to upload).

```sh
claude mcp add --transport http tlis-curator https://curator.tlis.sk/api/mcp --header "Authorization: Bearer tlk_…"
```

Tools: whoami, list_streams, get_status, list_segments, get_segment, list_folders, list_tracks, update_track,
create/update/delete_segment, list/create/update/delete_rule, get_calendar, get_listener_stats.

## Záznamy (recordings and history)

Liquidsoap records the main stream to `/replay` (a volume shared with the curator), one 256 kbps mp3 per hour. The
*Záznamy* screen picks a day and shows its recordings with a player, and the history of what played: every item the
curator handed out that really went on air (`play_log.started_at`) plus the live studio sessions. Clicking a row plays
the recording from that moment. Audio is kept `REPLAY_KEEP_DAYS` (hourly cleanup); the history is kept for good.

## Prepisovňa (transcripts of the archive)

Every CMS episode with audio, and how far its processing is: *Transcript* (speech to text) and *Embedding* (not stored
yet). The work is done by a separate container, `transcribe` (`../transcribe`, faster-whisper on CPU), that only talks
to the curator:

- `POST /api/transcribe/worker/claim` → the next episode from the queue, or 204 (paused, nothing queued, or another
  worker has it: one episode at a time, setting `transcribe.parallel`).
- `GET /api/transcribe/worker/audio/<episode>` → the audio, proxied from the CMS.
- `POST /api/transcribe/worker/report` → progress with the new sentences, then done / failed. The answer tells the
  worker to pause (it keeps its place) or to drop the job.

Workers pull, with a shared token (`SCHEDULER_TOKEN` inside the stack, `TRANSCRIBE_TOKEN` for a worker elsewhere), so
the same image can later run on another machine with `CURATOR_URL=https://curator.tlis.sk`.

- **Queue**: always the episode being worked on plus at least one waiting. When only the one being worked on is left,
  the newest episode without a transcript is added. Episodes added by hand make the queue longer; nothing is added
  automatically until it is short again. Starts **paused**.
- **Text**: one row per sentence (start, end) and every word with its own start/end and confidence. Music and silence
  are skipped by voice detection; *Reč* shows how much of the audio was speech.
- **Exports** (`/api/transcribe/<episode>?format=`): `json` (everything), `srt-words` (one cue per word),
  `srt-sentences`, `vtt`, `txt`.
- **Highlights**: a time range with a kind (joke, punch line, quote, moment), a state (new → approved → used, or
  rejected: kept, so the same line is not picked twice) and tags. An episode can be marked as *gone through*.
- The transcript opens as a drawer (from Prepisovňa and from an episode's detail) and as its own page
  `#/transcripts/<episode>?t=<ms>`.
- MCP: `list_transcripts`, `get_transcript`, `search_transcripts`, `list_highlights`, `add_highlight`,
  `update_highlight`, `mark_highlights_extracted`, `get_transcription_status`.

## Listener statistics

Polled from Icecast `/admin/listclients` (needs `ICECAST_ADMIN_PASSWORD`) for every mountpoint.

- A **listener** is IP + user agent, so a client reconnecting every 20 minutes stays one listener with many
  sessions (that's what broke the old icecast-listeners repo, together with the missing IPs).
- **Real IPs**: Icecast 2.5 trusts `X-Forwarded-For` only from a trusted proxy. `icecast/start.sh` adds a virtual
  listen socket for `ICECAST_TRUSTED_PROXY` (default `coolify-proxy`, resolved at startup).
- **Bot** if any: user agent empty or a tool/bot (curl, python, ffmpeg/Lavf, RadioTools, crawlers…); on air over
  8 h in one go; 4+ reconnects of nearly identical length; more than 5 parallel connections. Admins and *Upravuje
  všetko* roles can override (je človek / je bot).
- Screens: live list, humans vs. all connections graph, per day (unique, hours, average session, peak, bots),
  per segment (average and peak humans while it played). Full IPs only for roles with *Vidí IP*.

## Develop

Everything runs in Docker (no host `npm install`):

```sh
docker compose up --build scheduler           # from the repo root, http://localhost:8400
```

After changing `src/db/schema.ts`: `npm run db:generate` (inside the container) writes a new migration into
`drizzle/`; migrations run automatically on start.

## Env

| Var | |
|---|---|
| `SCHEDULER_TOKEN` | shared secret between liquidsoap and the curator (required) |
| `ICECAST_ADMIN_PASSWORD` | for listener statistics |
| `CMS_URL` | default `https://cms.tlis.sk` |
| `ICECAST_URL` | default `http://icecast:8000` |
| `MAIN_STREAM` | name of the main mountpoint on first start, default `tlis` |
| `LISTENER_MOUNTS` | default every `/<mountpoint>.mp3` |
| `DATA_DIR` | default `/data` |
| `REPLAY_DIR` | recordings written by liquidsoap, default `/replay` |
| `REPLAY_KEEP_DAYS` | recordings older than this are deleted (hourly), default `3` |

## Proposed features (not built)

- **Max priority per role**, so members can't override everything with P1000.
- **IP retention**: anonymise listener IPs after N days (GDPR).
