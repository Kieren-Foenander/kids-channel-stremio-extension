# When a programme does not play

Take one press of Play in Stremio and follow it through the Worker's logs. Each line is JSON with the message `Channel playback`:

```sh
bunx wrangler tail kids-channels --format json
```

| `event` | Meaning |
| --- | --- |
| `cdn_handoff` | TorBox gave an address and Stremio was sent to it. `cdnHost` says which server. |
| `selection_unavailable` | There was nothing to play. `reason` says why, below. For TV the holding clip played and the episode was put off. |
| `deferred_snapshot` | Stremio asked for an episode from an older list that has been put off since. The holding clip played and the Channel did not move. |
| `programme_rejected` | The programme is not on the Channel. |

Stremio also sends `HEAD` to every address before anyone presses Play. Those are answered without a log line and never move a Channel.

| `reason` | Meaning |
| --- | --- |
| `no-sources` | Both indexes answered and had nothing for it. |
| `sources-exhausted` | Every source found has been tried in the last day. |
| `wrong-files`, `slow-files`, `source-rejected` | The last source tried did not hold the programme, never listed its files, or was refused by TorBox. |
| `downloading` | TorBox is fetching it. A Preparation Run looks again. |
| `out-of-time` | The search took longer than a viewer should wait (6 seconds for TV, 20 for a movie). It went on after the answer. |
| `no-answer` | TorBox or an index did not answer. |
| `no-address` | There is a stream, but TorBox gave no address for it. The TV Channel stays where it is. |
| `account-refused`, `account-full` | TorBox refused the token, or the account is at its limit. The TV Channel stays where it is. |

If `cdn_handoff` is the last line and Stremio reports `ERROR_CODE_IO_BAD_HTTP_STATUS`, the fault is after the Worker. Check [TorBox's status](https://status.torbox.app/) and a fresh link from the same account on the same device. The Worker cannot see what TorBox answers the player.

## D1 limits

The free plan allows 5 million rows read and 100,000 written a day. Over either, every query fails until the daily reset. Billing counts the rows a query scans, not the size of the database. To find which queries use the most:

```sh
bunx wrangler d1 insights kids-channels --time-period 1d --sort-by reads --sort-direction DESC --limit 100
```
