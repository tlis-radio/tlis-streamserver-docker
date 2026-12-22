# Curator todo

From the meeting notes, 2026-12-22. Status: waiting / doing / done / deferred.
Everything starts as waiting; each point is decided with kordo one by one before it is built.

## Big

| # | Feature | What was asked | Already there | Status |
|---|---|---|---|---|
| 1 | Songs leave a segment by age | A segment has 0 or 1 rule: N days after a song was added to it, remove it (or move it to another segment). Log of what was removed / moved. In production only Novinky uses it, and it only removes. | Nothing. The date a song was added to a segment is not stored yet. | waiting |
| 2 | Folder linked to a segment | Every song in the folder plays in the segment; adding / removing a file syncs by itself. Used for the rotation by person: Novinky, Ado, Multivitamin, Rasto, Peterson, Tlisáci, 90te roky. | Songs are added to segments by hand. A Zostava can already take turns between segments. | waiting |
| 3 | Event teasers | Ads for events with an end date, played at any time together with a jingle. | Rules can expire, but nothing can be mixed into whatever segment is on air. | waiting |
| 4 | Live sync | Several people work in the calendar, library and segments at once and see each other's changes (sockets). | Nothing, these screens load once. | waiting |

## Small

| # | Feature | What was asked | Already there | Status |
|---|---|---|---|---|
| 5 | Duplicates on upload (high priority) | Match artist + title on upload and show which segments the song is in. Hide the FALLBACK ones, Pumptracks may show; preferably a toggle per segment. | Nothing | waiting |
| 6 | Explicit tag | Explicit songs play only after 22:00. | Free tags exist, the picker ignores them. | waiting |
| 7 | Library filters | By who uploaded it (main one), plus more advanced filters. | Search, kind, genre, tag. The uploader is already in the data. | waiting |
| 8 | Move folders | Move a folder into another one. | The server can do it; dragging works only for songs. | waiting |
| 9 | Song info on the website | Who added the song and whose segment it is. | The public API sends only the segment name. Needs a cms-web change too. | waiting |
| 10 | Rename segments | "Blok" or "Rotácia" instead of "Segment". | - | waiting |
| 11 | Login page | Plain text, no link: "Ak si zabudol login, napíš Žltému." | Nothing | waiting |
| 12 | Percentage split | Segments that overlap share the air by a ratio, also with Novinky and at equal priority. Priorities stay. Not now, only a note. | At equal priority the newer rule wins. | waiting |

## Bug

| # | Problem | Cause | Status |
|---|---|---|---|
| 13 | The 4:20 jingle never played | On Tue, Sat and Sun, Ranný chill (priority 5) covers 4:20 and beats the 420 rule (priority 2). It needs 6 or more. Also, the playing song always finishes, so a song longer than the 5 min window can skip it. | waiting |

## Open questions

- 6: until what time in the morning may explicit songs play?
- 10: Blok or Rotácia?
- Phil: "nech si vieme dávať veci do prdele": what exactly is meant?

## Answered

- Do songs play to the end? Yes. Only a single file set to start exactly on time cuts the playing song.
