# What is kept, and for how long

The daily cron (03:00 UTC) deletes rows nothing reads any more, over all Households at once (`dropOldRows` in `src/server/upkeep.ts`). None of it affects what a Channel plays.

| State | Kept |
| --- | --- |
| TV history | The last 10 per Channel, and the advance that can still be undone, however old |
| Movie history | The last 10 per Channel |
| Movie rotations | The cycle that is playing |
| Preparation Runs | The last 10 per Household, and any still running |
| Sources that did not play | Until they may be tried again |
| Unavailable Episodes | Until they play, or a day after they were last tried |
| PIN tries | A day |
| Chosen streams | A day after they were last confirmed. See below |

## Torrents in the family's TorBox account

A stream that has expired may still have its torrent in TorBox. If this app added the torrent (`torrent_added`), the cron deletes it there once the stream is six hours past its date, twelve every quarter of an hour (`tidyTorrents`). The wait gives a Preparation Run time to renew one that is still wanted. A torrent the family added itself is never deleted. When TorBox does not delete one, it is tried again for a week.

Connecting another account, disconnecting, and deleting a Household also delete the torrents this app added, up to forty.
