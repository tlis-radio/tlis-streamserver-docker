# TLIS Kurátor (scheduler)

Web app on **curator.tlis.sk** where TLIS members plan what the stream plays. Liquidsoap stays the playback
engine; the curator decides *what* and *when*.

- **Login**: TLIS CMS (Directus) account, same as tlis.sk/dashboard and Radio Ralley.
- **Access**: Directus admins always. An admin allows other roles on the *Nastavenia* screen
  (*Prístup* = upload + own segments, *Upravuje všetko* = everyone's segments, rules, tracks and the Default).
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

- **Segment** = named set of songs + its own jingles, *jingle every N songs*, optional *start* and *end* jingle.
- **Rule** = when a segment plays: `DAYS` + `TIME` + `LENGTH` + `REPEAT` (weekly / once) + `PRIORITY`.
  Several rules per segment. A once-rule expires when it ends.
- **Default** segment: always exists, runs 24/7 at priority 0, has no rules and isn't drawn in the calendar.
  Every gap between rules is Default.
- Overlaps: the highest priority wins (tie → the newer rule). E.g. *Chill* every Monday 7:00–9:00 at P1 and a
  one-off *Hard music* Monday 7:30 at P10: hard music takes over at 7:30, chill comes back after it.
- Layers on air: studio live (liquidsoap harbor) > one-off files in `planovane_relacie/scheduled.json` >
  curator > the old time-of-day folders (only if the curator is down or Default is empty).
- The current song always finishes; a segment can overrun by up to one song.
- When a segment stops being on air, its **end jingle** plays once after its last song; a new segment starts with
  its **start jingle**.
- **Shuffle**: never-played tracks first, otherwise a random pick from the least recently played half
  (picking strictly the oldest would freeze one shuffle into a fixed order).
- Liquidsoap asks one item ahead; the curator estimates when that item starts from the previous item's
  duration, and liquidsoap reports the real start (`on_track`).

## Streams

`STREAMS=tlis` (comma list). Each stream has its own calendar (rules carry a `stream`) and its own Icecast mount
`/<stream>.mp3`, public at `curator.tlis.sk/stream/<stream>.mp3`. A second channel = another liquidsoap output
with `SCHEDULER_STREAM=<name>`; the UI shows a stream picker once there is more than one.

## Listener statistics

Polled from Icecast `/admin/listclients` (needs `ICECAST_ADMIN_PASSWORD`) for every stream mount + `/studio.mp3`.

- A **listener** is IP + user agent, so a client reconnecting every 20 minutes stays one listener with many
  sessions (that's what broke the old icecast-listeners repo, together with the missing IPs).
- **Real IPs**: Icecast 2.5 trusts `X-Forwarded-For` only from a trusted proxy. `icecast/start.sh` adds a virtual
  listen socket for `ICECAST_TRUSTED_PROXY` (default `coolify-proxy`, resolved at startup).
- **Bot** if any: user agent empty or a tool/bot (curl, python, ffmpeg/Lavf, RadioTools, crawlers…); on air over
  8 h in one go; 4+ reconnects of nearly identical length; more than 5 parallel connections. Admins and *Upravuje
  všetko* roles can override (je človek / je bot).
- Screens: live list, humans vs. all connections graph, per day (unique, hours, average session, peak, bots),
  per segment (average and peak humans while it played). Full IPs only for admins, others see `1.2.3.x`.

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
| `STREAMS` | default `tlis` |
| `LISTENER_MOUNTS` | default every `/<stream>.mp3` + `/studio.mp3` |
| `DATA_DIR` | default `/data` |

## Proposed features (not built)

- **Play in order** per segment (DJ-set style playlist rotation). The schema already has `segments.order_mode`
  and `segment_tracks.position`; only the picker and a drag-to-sort list are missing.
- **Max priority per role**, so members can't override everything with P1000.
- **IP retention**: anonymise listener IPs after N days (GDPR).
- Import of the existing time-of-day folders into the Default segment.
