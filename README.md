# Snipset

_Working repo name: shortlist. The app is called Snipset and lives at https://snipset.app._

Save short videos from Facebook, YouTube, Instagram or TikTok, cut them into
exercises with start and end times, build workouts, plan the week and play a
workout with looping clips, rep counts, timers and rest breaks. Recipes and
other categories work too.

It's an installable web app (PWA) backed by Supabase. On Android, install it
from Chrome ("Add to Home screen" / "Install app"), and it shows up in the
Share menu of other apps.

- `index.html`, `styles.css`, `app.js`: the app
- `players.js`: link parsing and embedded players for each platform
- `media.js`: video files you bring in (thumbnail, shrinking big recordings, shared files)
- `sw.js`: offline cache and the Android share target (links and video files)
- `supabase/*.sql`: database tables, folders, storage buckets and row level security
- `supabase/functions/link-info`: looks up a link's caption and thumbnail
- `config.js`: Supabase URL and publishable key (safe to be public)

## Offline

- Video files (MoveKit clips, screen recordings) are kept on the phone the first time they play (Cache API, `snipset-videos`).
- Each routine has **Download for offline**; Settings has **Download all exercise videos** and **Remove downloaded videos**.
- On Wi-Fi the app quietly saves today's planned routine a few seconds after opening.
- The app keeps a copy of your lists in IndexedDB (`snipset-offline`), so it opens with no signal.
- Sets logged offline wait in a queue and sync (upsert by id) when the connection is back.
- YouTube, Facebook, TikTok and Instagram links always need a connection.
