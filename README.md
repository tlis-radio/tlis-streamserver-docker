# Tlis StreamServer: Docker Edition

The TLIS streamserver as Docker services:

1. **Icecast**: the broadcast server. Liquidsoap pushes into it, listeners connect to it (`/<mountpoint>.mp3`).
2. **Liquidsoap**: plays. It takes the studio feed (harbor `:8100`, `/studio.mp3` and `/extra.mp3`), otherwise asks the
   curator what to play next, and records the main stream to hourly files.
3. **Scheduler, "TLIS Kurátor"**: decides what plays (calendar, segments, library), listener statistics, recordings and
   play history. See [scheduler/README.md](scheduler/README.md). It runs as **two containers from one image**
   (`SCHEDULER_ROLE`, enforced in `scheduler/src/middleware.ts`):
   - `scheduler-playout` (`playout`): only `/api/liquidsoap/*`, internal, no domain. Liquidsoap talks only to this.
   - `scheduler` (`web`): the UI, its API, public "now playing", the listener poller and replay cleanup.

   Slow web requests, uploads or statistics can't delay what goes on air. They share only the SQLite on
   `scheduler-data` (WAL, 3 s busy timeout).

4. **Editor, "Strih"**: makes short vertical clips out of archive episodes (captions from the transcript, TLIS
   templates, MP4 render with Remotion). Its own container, served under the curator's address at `/editor` and
   embedded in the curator as the *Strih* screen, so it uses the curator's login. Projects are kept by the curator
   (`clip_projects`, `/api/clips`); see the comments at the top of `editor/server.mjs` and `editor/src/doc.ts`.

On air, highest first: outside broadcast (`/extra.mp3`) > studio (`/studio.mp3`) > curator > offline tone
(sine + noise, only when the curator is down or a mountpoint's Default is empty).

Deployment on Coolify uses `compose.coolify.yaml` with the images built by `.github/workflows/build-images.yml`
(push to `main` → `latest`, any other branch → its name).

## Local setup

`docker compose up --build` (needs `auth.env` and `.env` with the passwords and `SCHEDULER_TOKEN`).

| Port | |
|---|---|
| 8000 | Icecast |
| 8100 | Liquidsoap harbor (studio streams in here) |
| 8400 | Curator web app |

## Volumes

- `scheduler-data` (`/data`): the curator's SQLite and audio library; liquidsoap mounts it read-only at the same path.
- `replay` (`/replay`): hourly recordings written by liquidsoap; the curator serves them (*Záznamy*) and deletes them
  after `REPLAY_KEEP_DAYS` (default 3).

- `editor-cache` (`/cache`): the editor's cache of episode audio, cut parts and rendered videos (cleaned by itself).
  Media used in clips are not here: they are files of the curator's library (which also keeps pictures and videos
  for that) or of the CMS.

## TODO

- [ ] explore better ways to manage icecast passwords in this project
