# The feeder

There is one problem on Cloudflare. adsb.fi, the service with the plane positions, does not answer requests that come from Cloudflare. The other free service, adsb.lol, allows only 500 requests a day.

So on Cloudflare the site does not fetch the planes itself. A small program called the feeder runs on another machine. It fetches the planes and pushes them to the site. The feeder is not part of this repository.

How the two talk:

1. The feeder opens a WebSocket to `/api/ingest`. It sends a secret token in the `Authorization` header.
2. The site sends `start` when someone opens the map, and `stop` when the last visitor leaves.
3. Between `start` and `stop`, the feeder sends the planes every 2 seconds as JSON: `{ now, source, ac: [...] }`. It may send vessels too (see below).
4. The feeder sends `ping` every 30 seconds and the site answers `pong`.

To turn this on, give the Worker the token:

```
npx wrangler secret put FEED_TOKEN
```

Without this secret, `/api/ingest` does not exist.

The site checks every field of what the feeder sends. If the token leaks, someone could show wrong planes or vessels until you change it. They could not do anything else.

If the feeder stops, the site waits 8 seconds and then tries the data services itself. On Cloudflare that means slow updates from adsb.lol.

## Vessels

The feeder may also push the boats and ships on the same socket, as JSON: `{ now, source, vessels: [...] }`. Each vessel has the fields listed in [The vessels](api.md#the-vessels). Vessels can come in their own message or in the same message as the planes. The feeder can add `stale: true` when its own source of vessels has gone quiet.

The site checks every field. It drops any vessel outside the map's area plus about 1 km, or heard more than 15 minutes ago. It refuses a snapshot of more than 500 vessels.

While vessel snapshots keep coming, at least one every 30 seconds, the site does not connect to aisstream.io itself. It closes its own connection if it has one. When no vessels have come for 30 seconds, the site connects itself if it has its own key. Without a key, the vessels go off.

When someone opens the map and the connected feeder has sent vessels before on that connection, the site gives the feeder 30 seconds to send them before it connects to aisstream.io itself. If the site already has its own connection open, it keeps it.

A feeder with no source of vessels must leave `vessels` out of its messages. Any `vessels` array, even an empty one, tells the site that the feeder is supplying the vessels. The site then drops its own connection to aisstream.io and shows the feeder's list instead.
