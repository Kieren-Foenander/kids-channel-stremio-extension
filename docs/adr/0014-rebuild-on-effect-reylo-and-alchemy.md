# Rebuild on Effect, Reylo and Alchemy

The server is rebuilt on Effect v4, with typed SQL files (Reylo) and with its infrastructure declared in code (Alchemy). The Parent Page calls it through TanStack Start's server functions instead of a JSON API of its own. This is the stack the maintainer's other apps use, so one set of habits, lint rules and pipelines covers all of them.

What an installed add-on depends on does not change: its addresses, Channel ids, catalogs and metadata, the live database, the stored PINs and sealed TorBox tokens, and the name of the Worker and its Workflow.

What changes with it:

- **Changes to a Channel are guarded by a revision.** A change is read, decided and saved only if the Channel still has the revision it was read at; otherwise it is decided again. This replaces the claim tables (`channel_advancements`, `movie_advancements`, `movie_channel_mutations`), whose left-over rows could stop a Channel from moving after an undo and made a Movie Channel repeat itself after it had been emptied. Those tables and `current_programmes` are no longer read or written. A later migration drops them, once going back to the old version is out of the question.
- **Random choices are spread evenly.** The old hash almost never picked one of three shows.
- **An episode without a source comes back after two other programmes**, as ADR 0013 meant. It used to be gone for a whole schedule. It stays its show's next episode until it plays: passing it does not count as watching it, and the show's later episodes get the holding clip until then. When no other show can play either, the show goes on with the one after it, so the Channel never stops for one episode. Stremio goes on playing the list it opened, so without that the Channel would leave episodes out. For the same reason a show that waited comes back among the others only when Stremio opens the Channel again, and only once the Channel has been left alone for three hours, because another device may be playing on through its own list.
- **New episodes are found.** Each show on a Channel is looked up at most once a day. A show that had finished goes on with its first new episode.
- **The cron runs every five minutes and does one job each time**: preparing Households, new episodes, old torrents, so each has its turn every quarter of an hour. Cloudflare's free plan allows a Worker fifty queries each time it runs, and one job could use up what the others need.
- **A movie comes back after at least half the library, and after at least four others.** With fewer than five movies, that is all of them, so they keep their order.
- **Only torrents this app added are deleted from TorBox**, and they now are deleted once out of use.
- **A stream that still plays is renewed** when its day is over, rather than deleted and searched for again.
- **A refused or full TorBox account ends the search** and leaves the TV Channel where it is.
- **Signed `/resolve` links are gone.** They lasted a day. The old stream resource answers with a `/watch` address under the Household's secret, and still never searches for anything or moves a Channel.

The Parent Page stays a single-page app as in ADR 0006. The document is now served by the Worker instead of prerendered, so its Content Security Policy uses a nonce.

Alchemy converts the table Wrangler kept its applied migrations in the first time it deploys to the live database. After that, Wrangler can no longer apply migrations there.
