# Curator todo

From the meeting notes, 2026-12-22. Status: waiting / doing / done / deferred.

## Big

| # | Feature | How it works | Status |
|---|---|---|---|
| 1 | Songs leave a blok by age | Setting in the blok: N days after a song was added it goes out, or moves to another blok. Red countdown + date on every song, list of what left ("Vypadnuté") with a way back. | done |
| 2 | Folder linked to a blok | The folder is a row in the blok's song list; files added to / removed from it sync by themselves. | done |
| 3 | Event teasers | Own page per mountpoint: jingle + ad between songs, at most once per N minutes, until the end date. | done |
| 4 | Live sync | Library, bloky, calendar and teasers update by themselves when someone else changes them. Unsaved edits in an open blok are kept. | done |

## Small

| # | Feature | How it works | Status |
|---|---|---|---|
| 5 | Duplicates on upload | Same artist + title: "Táto skladba už existuje"; close match: "Mysleli ste túto?". Pick the existing one or upload anyway; shows its bloky. Toggle per blok hides its name (on for the FALLBACK ones). | done |
| 6 | Explicit songs | true/false per song, hard rule: plays only 22:00–06:00. | done |
| 7 | Library filters | Who added it, blok, explicit, length, added, played. | done |
| 8 | Move folders | Drag a folder onto another one. | done |
| 9 | Song info on the website | Who added the song and whose blok it is. The curator sends it; web-dev plays the curator's stream, shows it and reports its listeners back (Poslucháči). tlis.sk still plays the old stream. | doing |
| 10 | Segment → Blok | In all texts. | done |
| 11 | Login page | "Ak si zabudol login, napíš Žltému." | done |
| 12 | Percentage split | Every rule has a share of the songs (100 % = as before). The higher priority takes its share first, the rest goes to what is below. Shown side by side in the calendar and in the rule drawer. | done |

## Bug

| # | Problem | Cause | Status |
|---|---|---|---|
| 13 | The 4:20 jingle never played | It lost to Ranný chill (priority 5). The nightly rule now has priority 6; a song longer than its 5 min window can still skip it. | done |

## Open questions

- 6: is 06:00 the right morning end for explicit songs?
- Phil: "nech si vieme dávať veci do prdele": what exactly is meant?

## Answered

- Do songs play to the end? Yes. Only a single file set to start exactly on time cuts the playing song, and an
  explicit song that would still play outside its hours is skipped.
