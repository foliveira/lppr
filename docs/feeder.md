# The feeder

There is one problem on Cloudflare. adsb.fi, the service with the plane positions, does not answer requests that come from Cloudflare. The other free service, adsb.lol, allows only 500 requests a day.

So on Cloudflare the site does not fetch the planes itself. A small program called the feeder runs on another machine. It fetches the planes and pushes them to the site. The feeder is not part of this repository.

How the two talk:

1. The feeder opens a WebSocket to `/api/ingest`. It sends a secret token in the `Authorization` header.
2. The site sends `start` when someone opens the map, and `stop` when the last visitor leaves.
3. Between `start` and `stop`, the feeder sends the planes every 2 seconds as JSON: `{ now, source, ac: [...] }`.
4. The feeder sends `ping` every 30 seconds and the site answers `pong`.

To turn this on, give the Worker the token:

```
npx wrangler secret put FEED_TOKEN
```

Without this secret, `/api/ingest` does not exist.

The site checks every field of what the feeder sends. If the token leaks, someone could show wrong planes until you change it. They could not do anything else.

If the feeder stops, the site waits 8 seconds and then tries the data services itself. On Cloudflare that means slow updates from adsb.lol.
